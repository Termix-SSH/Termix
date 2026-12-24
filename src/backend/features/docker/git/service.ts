// Stacks made from a Git repository: clone, look at what a pull would change,
// and pull. Git runs on the host when it is there; otherwise Termix fetches
// over https and copies the files. Nothing is deployed from here.
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { join } from "node:path";
import type { SFTPWrapper } from "ssh2";
import { COMPOSE_FILES, shellQuote } from "../../../hosts/scripts/index.js";
import type { FeatureContext } from "../../types.js";
import type { DockerSession } from "../sessions.js";
import {
  MAX_FILE_BYTES,
  getSftp,
  runCommand,
  sftpOp,
  sftpWrite,
} from "../stack-io.js";
import { gitAuthFor } from "./credential.js";
import {
  GitError,
  NoGitError,
  applyScript,
  cloneScript,
  parseChanges,
  previewFrom,
  previewScript,
  remoteHeadScript,
  runGitScript,
  statusScript,
  type GitChange,
  type GitPreview,
  type LocalMode,
} from "./host-git.js";
import { createGitStore, type GitStack } from "./store.js";
import { fetchSnapshot, remoteHead, type Snapshot } from "./termix-git.js";
import {
  GitInputError,
  parseBranch,
  parseComposePath,
  parseRepoUrl,
  type RepoUrl,
} from "./urls.js";

/** Path to blob id and size of each file Termix copied. */
export type Manifest = Record<string, [string, number]>;

export interface CreateInput {
  name: string;
  url: unknown;
  branch: unknown;
  composePath: unknown;
  credentialId: unknown;
}

export function parseCredentialId(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new GitInputError("Invalid credential");
  }
  return id;
}

/** The blob id git gives this content. */
export function blobId(content: Buffer): string {
  return createHash("sha1")
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest("hex");
}

const DIR_BATCH = 100;

type Stats = { isFile(): boolean; isSymbolicLink(): boolean; size: number };

const lstat = (sftp: SFTPWrapper, path: string) =>
  new Promise<Stats | null>((resolve) => {
    sftp.lstat(path, (err, stats) => resolve(err ? null : (stats as Stats)));
  });

const readFile = (sftp: SFTPWrapper, path: string) =>
  new Promise<Buffer>((resolve, reject) => {
    sftp.readFile(path, (err, data) => (err ? reject(err) : resolve(data)));
  });

/** A file under the stack folder that the host may have changed. */
async function hostState(
  sftp: SFTPWrapper,
  path: string,
  expected: [string, number] | null,
): Promise<"missing" | "same" | "changed"> {
  const stats = await lstat(sftp, path);
  if (!stats) return "missing";
  if (!expected || !stats.isFile() || stats.size !== expected[1]) {
    return "changed";
  }
  return blobId(await readFile(sftp, path)) === expected[0]
    ? "same"
    : "changed";
}

/** Refuses to write through a link a container may have put in the folder. */
async function assertNoLinks(
  sftp: SFTPWrapper,
  base: string,
  path: string,
  checked: Set<string>,
) {
  const parts = path.split("/").slice(0, -1);
  let current = base;
  for (const part of parts) {
    current = `${current}/${part}`;
    if (checked.has(current)) continue;
    if ((await lstat(sftp, current))?.isSymbolicLink()) {
      throw new GitError(`${path} goes through a link on the host`);
    }
    checked.add(current);
  }
}

export async function localEdits(
  sftp: SFTPWrapper,
  dir: string,
  manifest: Manifest,
  incoming: Iterable<string> = [],
): Promise<GitChange[]> {
  const edits: GitChange[] = [];
  for (const [path, expected] of Object.entries(manifest)) {
    const state = await hostState(sftp, `${dir}/${path}`, expected);
    if (state === "missing") edits.push({ status: "D", path });
    if (state === "changed") edits.push({ status: "M", path });
  }
  for (const path of incoming) {
    if (path in manifest) continue;
    if (await lstat(sftp, `${dir}/${path}`)) {
      edits.push({ status: "??", path });
    }
  }
  return edits;
}

export function manifestChanges(
  manifest: Manifest,
  snapshot: Pick<Snapshot, "files">,
): GitChange[] {
  const changes: GitChange[] = [];
  for (const [path, file] of snapshot.files) {
    if (!(path in manifest)) changes.push({ status: "A", path });
    else if (manifest[path][0] !== file.oid)
      changes.push({ status: "M", path });
  }
  for (const path of Object.keys(manifest)) {
    if (!snapshot.files.has(path)) changes.push({ status: "D", path });
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

const manifestOf = (snapshot: Snapshot): Manifest =>
  Object.fromEntries(
    [...snapshot.files].map(([path, file]) => [path, [file.oid, file.size]]),
  );

const parseManifest = (stack: GitStack): Manifest =>
  stack.files ? (JSON.parse(stack.files) as Manifest) : {};

async function makeDirs(session: DockerSession, base: string, paths: string[]) {
  const dirs = [
    ...new Set(
      paths
        .map((path) => posix.dirname(path))
        .filter((dir) => dir !== ".")
        .map((dir) => `${base}/${dir}`),
    ),
  ];
  for (let i = 0; i < dirs.length; i += DIR_BATCH) {
    const batch = dirs.slice(i, i + DIR_BATCH).map(shellQuote);
    const made = await runCommand(
      session,
      `mkdir -p -- ${batch.join(" ")} 2>&1`,
    );
    if (made.code !== 0) throw new GitError(made.output.trim());
  }
}

async function writeFiles(
  session: DockerSession,
  sftp: SFTPWrapper,
  dir: string,
  snapshot: Snapshot,
  paths: string[],
) {
  const checked = new Set<string>();
  for (const path of paths) await assertNoLinks(sftp, dir, path, checked);
  await makeDirs(session, dir, paths);
  for (const path of paths) {
    const file = snapshot.files.get(path)!;
    const target = `${dir}/${path}`;
    await sftpWrite(sftp, target, await snapshot.read(file.oid));
    if (file.executable) {
      await sftpOp((done) => sftp.chmod(target, 0o755, done));
    }
  }
}

export function createGitService(ctx: FeatureContext) {
  const store = createGitStore(ctx);
  const tmpRoot = async () => join(await ctx.files.dataDir(), "git");

  const authOf = (session: DockerSession, stack: GitStack, repo: RepoUrl) =>
    gitAuthFor(stack.credentialId, session.userId, repo);

  const snapshotOf = async (
    session: DockerSession,
    stack: GitStack,
    depth: number,
  ) => {
    const repo = parseRepoUrl(stack.url);
    return fetchSnapshot({
      repo,
      auth: await authOf(session, stack, repo),
      branch: stack.branch,
      depth,
      since: stack.commitId,
      tmpRoot: await tmpRoot(),
    });
  };

  const locationOf = (root: string, stack: GitStack) => ({
    root,
    name: stack.stack,
  });

  /** Copies a repository over for a host without git. */
  const createByCopy = async (
    session: DockerSession,
    root: string,
    name: string,
    snapshot: Snapshot,
    composePath: string | null,
  ) => {
    const compose =
      composePath ?? COMPOSE_FILES.find((file) => snapshot.files.has(file));
    if (!compose || !snapshot.files.has(compose)) {
      throw new GitInputError(
        "There is no compose file at that path in the repository",
      );
    }
    const dir = `${root}/${name}`;
    const made = await runCommand(
      session,
      `mkdir -p -- ${shellQuote(root)} && mkdir -- ${shellQuote(dir)} 2>&1`,
    );
    if (made.code !== 0) {
      throw new GitError("A stack with this name exists", "STACK_EXISTS", 409);
    }
    const sftp = await getSftp(session.client);
    try {
      await writeFiles(session, sftp, dir, snapshot, [
        ...snapshot.files.keys(),
      ]);
    } catch (error) {
      await runCommand(session, `rm -rf -- ${shellQuote(dir)}`);
      throw error;
    } finally {
      sftp.end();
    }
    return compose;
  };

  return {
    store,

    async create(
      session: DockerSession,
      root: string,
      input: CreateInput,
    ): Promise<{ composePath: string; mode: GitStack["mode"] }> {
      const repo = parseRepoUrl(input.url);
      const branch = parseBranch(input.branch);
      const composePath = parseComposePath(input.composePath);
      const credentialId = parseCredentialId(input.credentialId);
      const auth = await gitAuthFor(credentialId, session.userId, repo);
      const entry = {
        hostId: session.hostId,
        stack: input.name,
        url: repo.url,
        credentialId,
        userId: session.userId,
      };

      try {
        const sections = await runGitScript(
          session.client,
          cloneScript(
            { root, name: input.name },
            repo,
            auth,
            branch,
            composePath,
          ),
        );
        const compose = sections.get("compose") ?? "";
        await store.add({
          ...entry,
          mode: "host",
          branch: sections.get("branch") || branch || "main",
          composePath: compose,
          commitId: sections.get("commit") ?? "",
          files: null,
        });
        return { composePath: compose, mode: "host" };
      } catch (error) {
        if (!(error instanceof NoGitError)) throw error;
      }

      if (repo.protocol !== "https") {
        throw new GitError(
          "Git is not installed on this host, so only https URLs work",
          "GIT_MISSING",
        );
      }
      const snapshot = await fetchSnapshot({
        repo,
        auth,
        branch,
        depth: 1,
        tmpRoot: await tmpRoot(),
      });
      try {
        const compose = await createByCopy(
          session,
          root,
          input.name,
          snapshot,
          composePath,
        );
        await store.add({
          ...entry,
          mode: "termix",
          branch: snapshot.branch || branch || "main",
          composePath: compose,
          commitId: snapshot.commit,
          files: JSON.stringify(manifestOf(snapshot)),
        });
        return { composePath: compose, mode: "termix" };
      } finally {
        await snapshot.dispose();
      }
    },

    async localEdits(
      session: DockerSession,
      root: string,
      stack: GitStack,
    ): Promise<GitChange[]> {
      if (stack.mode === "host") {
        const sections = await runGitScript(
          session.client,
          statusScript(locationOf(root, stack), parseRepoUrl(stack.url)),
        );
        return parseChanges(sections.get("dirty") ?? "");
      }
      const sftp = await getSftp(session.client);
      try {
        return await localEdits(
          sftp,
          `${root}/${stack.stack}`,
          parseManifest(stack),
        );
      } finally {
        sftp.end();
      }
    },

    /** Fetches and says what a pull would change. */
    async preview(
      session: DockerSession,
      root: string,
      stack: GitStack,
    ): Promise<GitPreview> {
      let preview: GitPreview;
      if (stack.mode === "host") {
        const repo = parseRepoUrl(stack.url);
        preview = previewFrom(
          await runGitScript(
            session.client,
            previewScript(
              locationOf(root, stack),
              repo,
              await authOf(session, stack, repo),
              stack.branch,
              stack.composePath,
            ),
          ),
        );
      } else {
        const snapshot = await snapshotOf(session, stack, 20);
        const sftp = await getSftp(session.client);
        try {
          const manifest = parseManifest(stack);
          const dir = `${root}/${stack.stack}`;
          const incoming = snapshot.files.get(stack.composePath);
          const read = async (oid: string | undefined) =>
            oid
              ? (await snapshot.read(oid)).toString("utf8", 0, MAX_FILE_BYTES)
              : "";
          let oldCompose = "";
          try {
            oldCompose = await read(manifest[stack.composePath]?.[0]);
          } catch {
            // Not in the shallow copy: compare with what is on the host.
            const path = `${dir}/${stack.composePath}`;
            if ((await lstat(sftp, path))?.isFile()) {
              oldCompose = (await readFile(sftp, path)).toString("utf8");
            }
          }
          preview = {
            head: stack.commitId,
            target: snapshot.commit,
            commits: snapshot.commit === stack.commitId ? [] : snapshot.commits,
            files: manifestChanges(manifest, snapshot),
            oldCompose,
            newCompose: await read(incoming?.oid),
            localEdits: await localEdits(
              sftp,
              dir,
              manifest,
              snapshot.files.keys(),
            ),
          };
        } finally {
          sftp.end();
          await snapshot.dispose();
        }
      }
      await store.update(stack.hostId, stack.stack, {
        remoteCommit: preview.target,
        checkedAt: new Date().toISOString(),
      });
      return preview;
    },

    async pull(
      session: DockerSession,
      root: string,
      stack: GitStack,
      target: string,
      local: LocalMode,
    ): Promise<void> {
      if (!/^[0-9a-f]{40,64}$/.test(target)) {
        throw new GitInputError("Check for changes first");
      }
      if (stack.mode === "host") {
        await runGitScript(
          session.client,
          applyScript(
            locationOf(root, stack),
            parseRepoUrl(stack.url),
            target,
            local,
            stack.composePath,
          ),
        );
        await store.update(stack.hostId, stack.stack, {
          commitId: target,
          remoteCommit: target,
        });
        return;
      }

      const snapshot = await snapshotOf(session, stack, 1);
      try {
        if (snapshot.commit !== target) {
          throw new GitError(
            "The repository changed since you looked, check for changes again",
            "GIT_MOVED",
            409,
          );
        }
        if (!snapshot.files.has(stack.composePath)) {
          throw new GitInputError(
            "There is no compose file at that path in the repository",
          );
        }
        const manifest = parseManifest(stack);
        const dir = `${root}/${stack.stack}`;
        const sftp = await getSftp(session.client);
        try {
          const edits = await localEdits(
            sftp,
            dir,
            manifest,
            snapshot.files.keys(),
          );
          if (edits.length > 0 && local === "block") {
            throw new GitError(
              "Files were edited on the host, keep them or throw them away first",
              "GIT_LOCAL_EDITS",
              409,
            );
          }
          const edited = new Set(edits.map((edit) => edit.path));
          const keep = local === "keep" ? edited : new Set<string>();
          const write = [...snapshot.files]
            .filter(
              ([path, file]) =>
                !keep.has(path) &&
                (edited.has(path) || manifest[path]?.[0] !== file.oid),
            )
            .map(([path]) => path);
          await writeFiles(session, sftp, dir, snapshot, write);
          const checked = new Set<string>();
          for (const path of Object.keys(manifest)) {
            if (snapshot.files.has(path) || keep.has(path)) continue;
            await assertNoLinks(sftp, dir, path, checked);
            await sftpOp((done) => sftp.unlink(`${dir}/${path}`, () => done()));
          }
        } finally {
          sftp.end();
        }
        await store.update(stack.hostId, stack.stack, {
          commitId: target,
          remoteCommit: target,
          files: JSON.stringify(manifestOf(snapshot)),
        });
      } finally {
        await snapshot.dispose();
      }
    },

    /** Only reads the branch's newest commit, for "Update available". */
    async checkRemote(
      session: DockerSession,
      stack: GitStack,
    ): Promise<string> {
      const repo = parseRepoUrl(stack.url);
      const auth = await authOf(session, stack, repo);
      const commit =
        stack.mode === "host"
          ? ((
              await runGitScript(
                session.client,
                remoteHeadScript(repo, auth, stack.branch),
              )
            ).get("new") ?? "")
          : await remoteHead(repo, auth, stack.branch);
      await store.update(stack.hostId, stack.stack, {
        remoteCommit: commit || stack.remoteCommit,
        checkedAt: new Date().toISOString(),
      });
      return commit;
    },
  };
}

export type GitService = ReturnType<typeof createGitService>;
