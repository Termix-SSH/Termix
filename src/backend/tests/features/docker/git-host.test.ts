import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyScript,
  cloneScript,
  gitFailure,
  gitPrelude,
  previewFrom,
  previewScript,
  remoteHeadScript,
  runGitScript,
  statusScript,
  parseChanges,
} from "../../../features/docker/git/host-git.js";
import type { RepoUrl } from "../../../features/docker/git/urls.js";
import { commitFiles, localClient, makeRepo } from "./git-shell.js";

let base: string;
let source: string;
let root: string;
let repo: RepoUrl;

const COMPOSE = "services:\n  web:\n    image: nginx\n";

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "termix-git-"));
  root = join(base, "stacks");
  source = makeRepo(join(base, "source"), {
    "compose.yaml": COMPOSE,
    "site/index.html": "one\n",
    "old.txt": "old\n",
  });
  // Only the test reaches git with a file URL; parseRepoUrl refuses it.
  repo = {
    url: `file://${source}`,
    protocol: "https",
    hostname: "example.com",
    host: "example.com",
  };
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

const at = (name = "web") => ({ root, name });
const stackFile = (path: string) => join(root, "web", path);
const clone = (compose: string | null = null) =>
  runGitScript(localClient(), cloneScript(at(), repo, null, null, compose));
const preview = async () =>
  previewFrom(
    await runGitScript(
      localClient(),
      previewScript(at(), repo, null, "main", "compose.yaml"),
    ),
  );
const apply = (target: string, mode: "block" | "discard" | "keep") =>
  runGitScript(
    localClient(),
    applyScript(at(), repo, target, mode, "compose.yaml"),
  );

describe("host git scripts", () => {
  it("clones without a .git folder in the stack", async () => {
    const result = await clone();

    expect(result.get("compose")).toBe("compose.yaml");
    expect(result.get("branch")).toBe("main");
    expect(result.get("commit")).toMatch(/^[0-9a-f]{40}$/);
    expect(existsSync(stackFile("compose.yaml"))).toBe(true);
    expect(existsSync(stackFile(".git"))).toBe(false);
    expect(existsSync(join(root, ".git-stacks", "web", "HEAD"))).toBe(true);
  });

  it("refuses a taken name and leaves nothing on a bad compose path", async () => {
    await clone();
    await expect(clone()).rejects.toMatchObject({ code: "STACK_EXISTS" });

    rmSync(join(root, "web"), { recursive: true });
    await expect(clone("missing.yaml")).rejects.toMatchObject({
      status: 400,
    });
    expect(existsSync(join(root, "web"))).toBe(false);
    expect(existsSync(join(root, ".git-stacks", "web"))).toBe(false);
  });

  it("refuses the file protocol as git is set up", async () => {
    const script = cloneScript(at(), repo, null, null, null);
    expect(script).toContain("GIT_ALLOW_PROTOCOL=https:ssh");
    expect(script).toContain("--no-recurse-submodules");
    expect(script).toContain("-- 'file://");
  });

  it("shows what a pull would change, then pulls it", async () => {
    await clone();
    const next = commitFiles(
      source,
      {
        "compose.yaml": `${COMPOSE}    restart: always\n`,
        "old.txt": null,
        "new.txt": "new\n",
      },
      "restart always",
    );

    const found = await preview();
    expect(found.target).toBe(next);
    expect(found.commits.map((c) => c.subject)).toEqual(["restart always"]);
    expect(found.files).toEqual(
      expect.arrayContaining([
        { status: "M", path: "compose.yaml" },
        { status: "D", path: "old.txt" },
        { status: "A", path: "new.txt" },
      ]),
    );
    expect(found.oldCompose).toBe(COMPOSE);
    expect(found.newCompose).toContain("restart: always");
    expect(found.localEdits).toEqual([]);

    const applied = await apply(found.target, "block");
    expect(applied.get("head")).toBe(next);
    expect(readFileSync(stackFile("compose.yaml"), "utf8")).toContain(
      "restart",
    );
    expect(existsSync(stackFile("old.txt"))).toBe(false);
  });

  it("blocks a pull over local edits until they are kept or thrown away", async () => {
    await clone();
    writeFileSync(stackFile("site/index.html"), "mine\n");
    writeFileSync(stackFile("new.txt"), "my file\n");
    writeFileSync(stackFile(".env"), "SECRET=1\n");
    rmSync(stackFile("old.txt"));
    commitFiles(
      source,
      {
        "site/index.html": "two\n",
        "new.txt": "theirs\n",
        "old.txt": "older\n",
      },
      "two",
    );

    const found = await preview();
    expect(found.localEdits.map((e) => e.path).sort()).toEqual([
      "new.txt",
      "old.txt",
      "site/index.html",
    ]);
    await expect(apply(found.target, "block")).rejects.toMatchObject({
      code: "GIT_LOCAL_EDITS",
    });

    await apply(found.target, "keep");
    expect(readFileSync(stackFile("site/index.html"), "utf8")).toBe("mine\n");
    expect(readFileSync(stackFile("new.txt"), "utf8")).toBe("my file\n");
    expect(existsSync(stackFile("old.txt"))).toBe(false);
    expect(readFileSync(stackFile(".env"), "utf8")).toBe("SECRET=1\n");
    expect(existsSync(join(root, ".git-stacks", "web", "termix-keep"))).toBe(
      false,
    );

    const status = await runGitScript(localClient(), statusScript(at(), repo));
    expect(parseChanges(status.get("dirty") ?? "").length).toBeGreaterThan(0);

    commitFiles(source, { "site/index.html": "three\n" }, "three");
    const again = await preview();
    await apply(again.target, "discard");
    expect(readFileSync(stackFile("site/index.html"), "utf8")).toBe("three\n");
    expect(readFileSync(stackFile(".env"), "utf8")).toBe("SECRET=1\n");
  });

  it("refuses to apply anything but what was shown", async () => {
    await clone();
    await preview();
    await expect(apply("0".repeat(40), "discard")).rejects.toMatchObject({
      code: "GIT_MOVED",
    });
  });

  it("reads the remote head without fetching", async () => {
    await clone();
    const next = commitFiles(source, { "x.txt": "x\n" }, "x");
    const result = await runGitScript(
      localClient(),
      remoteHeadScript(repo, null, "main"),
    );
    expect(result.get("new")).toBe(next);
  });

  it("keeps the token and key out of the command line", async () => {
    const seen: string[] = [];
    const client = localClient(seen);
    let commandLine = "";
    const exec = client.exec.bind(client);
    client.exec = ((command: string, cb: never) => {
      commandLine = command;
      return exec(command, cb);
    }) as typeof client.exec;

    await runGitScript(
      client,
      cloneScript(
        at(),
        repo,
        { kind: "token", username: "u", token: "s3cr3t-token" },
        null,
        null,
      ),
    );
    expect(commandLine).not.toContain("s3cr3t-token");
    expect(seen[0]).toContain("s3cr3t-token");
    expect(
      readFileSync(join(root, ".git-stacks", "web", "config"), "utf8"),
    ).not.toContain("s3cr3t-token");
  });

  it("uses a key file with an askpass for a passphrase", () => {
    const script = gitPrelude(
      { ...repo, protocol: "ssh" },
      { kind: "key", key: "KEY\r\nDATA\r\n", passphrase: "pp" },
    );
    expect(script).toContain("IdentitiesOnly=yes");
    expect(script).toContain("SSH_ASKPASS_REQUIRE=force");
    expect(script).not.toContain("BatchMode=yes");
    expect(script).not.toContain("\r");
  });

  it("only tells the credential helper about the repository's host", () => {
    const script = gitPrelude(repo, {
      kind: "token",
      username: "u",
      token: "t",
    });
    expect(script).toContain("credential.https://example.com.helper=");
    expect(script).toContain("-c 'credential.helper='");
    expect(script).toContain("core.hooksPath=/dev/null");
  });

  it("names a missing git", () => {
    const error = gitFailure({
      code: 4,
      stdout: "SCRIPT_ERR:nogit\n",
      stderr: "",
    });
    expect(error).toMatchObject({ code: "GIT_MISSING" });
  });
});
