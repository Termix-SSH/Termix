// For a host without git: Termix reads the repository over https itself and
// copies the files over SFTP. Nothing is checked out on the Termix server, and
// links and submodules in the repository are left out.
import fs from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { HttpClient } from "isomorphic-git";
import {
  isRefusedAddress,
  typedAddressAllowed,
} from "../../../hosts/typed-address.js";
import { safeOutboundFetch } from "../../../network/safe-outbound-fetch.js";
import { GitError, type GitAuth, type GitCommit } from "./host-git.js";
import { checkPack, TOO_BIG } from "./pack.js";
import { isSafeName, type RepoUrl } from "./urls.js";

const MAX_FILES = 2000;
const MAX_ENTRIES = 50_000;
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_RESPONSE = 200 * 1024 * 1024;
const MAX_REDIRECTS = 3;

interface RepoFile {
  oid: string;
  executable: boolean;
  size: number;
}

export interface Snapshot {
  commit: string;
  branch: string;
  files: Map<string, RepoFile>;
  /** Newest first, back to `since`. */
  commits: GitCommit[];
  read(oid: string): Promise<Buffer>;
  dispose(): Promise<void>;
}

async function collect(
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** git's HTTP through the net guard, staying on the repository's own host. */
export function gitHttp(repo: RepoUrl): HttpClient {
  return {
    async request({ url, method = "GET", headers = {}, body }) {
      let target = new URL(url);
      const origin = new URL(repo.url).origin;
      if (!(await typedAddressAllowed(repo.hostname))) {
        throw new GitError("That repository address is not allowed");
      }
      const sent = body ? await collect(body) : undefined;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (target.protocol !== "https:" || target.origin !== origin) break;
        const response = await safeOutboundFetch(
          target.href,
          {
            method,
            headers,
            body: sent ? new Uint8Array(sent) : undefined,
            redirect: "manual",
          },
          // A Git server on the LAN is normal; this machine is not.
          [repo.hostname],
          {},
          undefined,
          isRefusedAddress,
        );
        const location = response.headers.get("location");
        if (
          method === "GET" &&
          location &&
          response.status >= 300 &&
          response.status < 400
        ) {
          await response.body?.cancel().catch(() => {});
          target = new URL(location, target);
          continue;
        }
        return {
          url: target.href,
          method,
          statusCode: response.status,
          statusMessage: response.statusText,
          headers: Object.fromEntries(response.headers),
          body: limited(response),
        };
      }
      throw new GitError("The repository redirected somewhere else");
    },
  };
}

async function* limited(response: Response) {
  if (!response.body) return;
  let total = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_RESPONSE) {
      throw new GitError("The repository is too big to copy through Termix");
    }
    yield chunk;
  }
}

function authCallbacks(auth: GitAuth | null) {
  return {
    onAuth: () =>
      auth?.kind === "token"
        ? { username: auth.username, password: auth.token }
        : { cancel: true },
    onAuthFailure: () => ({ cancel: true }),
  };
}

/** The library's errors can carry response bodies; keep only what happened. */
function reachError(error: unknown): Error {
  if (error instanceof GitError) return error;
  const code = (error as { code?: string }).code ?? "";
  const status = (error as { data?: { statusCode?: number } }).data?.statusCode;
  const reason =
    code === "UserCanceledError" || status === 401 || status === 403
      ? "the credential was not accepted"
      : status === 404 || code === "NotFoundError"
        ? "the repository or branch was not found"
        : status
          ? `the server answered ${status}`
          : ((error as Error).message ?? "unknown error").slice(0, 200);
  return new GitError(`Termix could not reach the repository: ${reason}`);
}

export async function remoteHead(
  repo: RepoUrl,
  auth: GitAuth | null,
  branch: string,
): Promise<string> {
  const git = (await import("isomorphic-git")).default;
  try {
    const refs = await git.listServerRefs({
      http: gitHttp(repo),
      url: repo.url,
      prefix: `refs/heads/${branch}`,
      ...authCallbacks(auth),
    });
    return refs.find((ref) => ref.ref === `refs/heads/${branch}`)?.oid ?? "";
  } catch (error) {
    throw reachError(error);
  }
}

interface FetchOptions {
  repo: RepoUrl;
  auth: GitAuth | null;
  branch: string | null;
  depth: number;
  /** Where commits stop being listed. */
  since?: string;
  tmpRoot: string;
  http?: HttpClient;
}

/** A shallow copy of the branch with its file list. */
export async function fetchSnapshot(options: FetchOptions): Promise<Snapshot> {
  const git = (await import("isomorphic-git")).default;
  await mkdir(options.tmpRoot, { recursive: true });
  const dir = await mkdtemp(join(options.tmpRoot, "git-"));
  const dispose = () => rm(dir, { recursive: true, force: true });
  // Every pack is measured before anything is unpacked in memory.
  const checked = {
    promises: {
      ...fs.promises,
      writeFile: async (...args: Parameters<typeof fs.promises.writeFile>) => {
        if (String(args[0]).endsWith(".pack")) {
          await checkPack(args[1] as Buffer);
        }
        return fs.promises.writeFile(...args);
      },
    },
  };
  try {
    try {
      await git.clone({
        fs: checked,
        http: options.http ?? gitHttp(options.repo),
        dir,
        url: options.repo.url,
        ref: options.branch ?? undefined,
        singleBranch: true,
        depth: options.depth,
        noCheckout: true,
        noTags: true,
        noHooks: true,
        ...authCallbacks(options.auth),
      });
    } catch (error) {
      throw reachError(error);
    }
    const commit = await git.resolveRef({ fs, dir, ref: "HEAD" });
    const branch = (await git.currentBranch({ fs, dir })) || "";

    const files = new Map<string, RepoFile>();
    let total = 0;
    let entries = 0;
    const walk = async (oid: string, prefix: string) => {
      const { tree } = await git.readTree({ fs, dir, oid });
      for (const entry of tree) {
        if (++entries > MAX_ENTRIES) throw new GitError(TOO_BIG);
        if (!isSafeName(entry.path)) {
          throw new GitError("The repository has a file name Termix refuses");
        }
        const path = `${prefix}${entry.path}`;
        if (entry.type === "tree") {
          await walk(entry.oid, `${path}/`);
          continue;
        }
        if (entry.mode !== "100644" && entry.mode !== "100755") continue;
        const { blob } = await git.readBlob({ fs, dir, oid: entry.oid });
        total += blob.byteLength;
        if (files.size >= MAX_FILES || total > MAX_BYTES) {
          throw new GitError(TOO_BIG);
        }
        files.set(path, {
          oid: entry.oid,
          executable: entry.mode === "100755",
          size: blob.byteLength,
        });
      }
    };
    const { commit: head } = await git.readCommit({ fs, dir, oid: commit });
    await walk(head.tree, "");

    const commits: GitCommit[] = [];
    for (const entry of await git.log({ fs, dir, ref: commit, depth: 20 })) {
      if (entry.oid === options.since) break;
      commits.push({
        id: entry.oid,
        author: entry.commit.author.name,
        date: new Date(entry.commit.author.timestamp * 1000).toISOString(),
        subject: entry.commit.message.split("\n")[0],
      });
    }

    return {
      commit,
      branch,
      files,
      commits,
      read: async (oid) =>
        Buffer.from((await git.readBlob({ fs, dir, oid })).blob),
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
