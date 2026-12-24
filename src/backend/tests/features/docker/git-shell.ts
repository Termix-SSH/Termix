// A fake SSH client that runs the scripts with a local sh and real git, so
// the git scripts are tested as they are. Only the allowed protocols are
// widened to file, since the tests have no server.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import type { Client } from "ssh2";

export function localClient(
  seen: string[] = [],
  extra: Record<string, string> = {},
  rewrite: (script: string) => string = (script) => script,
): Client {
  return {
    exec(command: string, cb: (err: Error | null, stream: unknown) => void) {
      const child = spawn("sh", ["-c", command], {
        env: { ...process.env, HOME: "/nonexistent", ...extra },
      });
      const output = new PassThrough();
      const stream = Object.assign(output, {
        stderr: child.stderr,
        close: () => child.kill(),
      });
      // The scripts end stdin, which here goes to the child, not the output.
      (stream as unknown as { end: (data?: string) => void }).end = (
        data = "",
      ) => {
        seen.push(data);
        child.stdin.end(
          rewrite(
            data.replace(
              "GIT_ALLOW_PROTOCOL=https:ssh",
              "GIT_ALLOW_PROTOCOL=file",
            ),
          ),
        );
      };
      child.stdout.on("data", (chunk) => stream.emit("data", chunk));
      child.on("close", (code) => stream.emit("close", code));
      cb(null, stream);
      return true;
    },
  } as unknown as Client;
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

export function commitFiles(
  repo: string,
  files: Record<string, string | null>,
  message: string,
): string {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      git(repo, "rm", "-q", path);
      continue;
    }
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
    git(repo, "add", path);
  }
  git(repo, "commit", "-qm", message);
  return git(repo, "rev-parse", "HEAD");
}

export function makeRepo(dir: string, files: Record<string, string>): string {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  commitFiles(dir, files, "first");
  return dir;
}
