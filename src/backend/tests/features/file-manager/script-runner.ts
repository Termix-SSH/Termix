/**
 * Runs a script the way a host does, on this machine or in a container, so
 * the same tests cover GNU, BusyBox and macOS tools.
 */
import { execFileSync, spawn } from "node:child_process";
import { posixStreamScript } from "../../../hosts/scripts/shell.js";

export interface Target {
  name: string;
  /** Runs `sh` there with these arguments, keeping stdin open. */
  command: (args: string[]) => [string, string[]];
}

export const local: Target = {
  name: process.platform === "darwin" ? "macOS tools" : "this machine",
  command: (args) => ["sh", args],
};

export function dockerAvailable(): boolean {
  try {
    return (
      execFileSync("docker", ["version", "--format", "{{.Server.Os}}"], {
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 10_000,
      })
        .toString()
        .trim() === "linux"
    );
  } catch {
    return false;
  }
}

/** A container that stays up for the whole test file. */
export function startContainer(image: string): {
  target: Target;
  sh: (script: string) => string;
  stop: () => void;
} {
  const id = execFileSync("docker", [
    "run",
    "--detach",
    "--rm",
    "--init",
    image,
    "sleep",
    "900",
  ])
    .toString()
    .trim();
  const target: Target = {
    name: image,
    command: (args) => ["docker", ["exec", "-i", id, "sh", ...args]],
  };
  return {
    target,
    sh: (script) =>
      execFileSync("docker", ["exec", "-i", id, "sh"], {
        input: script,
      }).toString(),
    stop: () => {
      execFileSync("docker", ["rm", "--force", id], { stdio: "ignore" });
    },
  };
}

/**
 * Sends the script, then calls onData until it says the script is done, and
 * closes stdin the way the File Manager does.
 */
export function runOn(
  target: Target,
  script: string,
  onData: (chunk: Buffer) => boolean | void,
  signal?: AbortSignal,
): Promise<{ code: number | null; stderr: string }> {
  const { command, stdin } = posixStreamScript(script);
  const [program, args] = target.command(["-c", command]);
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: "pipe" });
    let stderr = "";
    signal?.addEventListener("abort", () => child.stdin.end(), { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      if (onData(chunk)) child.stdin.end();
    });
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stderr }));
    child.stdin.write(stdin);
  });
}
