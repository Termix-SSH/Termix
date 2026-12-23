/**
 * Real SSH servers in containers with throwaway accounts, for the tests that
 * change logins. They only run with docker and TERMIX_CHANGE_HOSTS set to
 * "all" or to names, like "debian,rocky".
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));

const ALL = ["debian", "alpine", "rocky"] as const;
export type Distro = (typeof ALL)[number];

const wanted = process.env.TERMIX_CHANGE_HOSTS ?? "";
const picked = ALL.filter(
  (distro) => wanted === "all" || wanted.split(",").includes(distro),
);
/** Only when the tests were asked for. */
export const RUNS = picked.length > 0;
/** All of them when none is picked, so the file shows as skipped and not as empty. */
export const DISTROS = RUNS ? picked : ALL;
/** What every account starts with. */
export const FIRST_PASSWORD = "Old-Pass-1x";

export interface ChangeHost {
  distro: Distro;
  port: number;
  /** Runs a script as root in the container. */
  sh: (script: string) => Promise<string>;
  /** Everything the SSH server and the login tools wrote. */
  logs: () => Promise<string>;
  stop: () => Promise<void>;
}

export async function startChangeHost(distro: Distro): Promise<ChangeHost> {
  const image = `termix-change-${distro}`;
  await run("docker", [
    "build",
    "-q",
    "-t",
    image,
    "-f",
    path.join(HERE, `${distro}.Dockerfile`),
    HERE,
  ]);
  const { stdout } = await run("docker", [
    "run",
    "-d",
    "--rm",
    "-p",
    "127.0.0.1::22",
    image,
  ]);
  const id = stdout.trim();
  const mapped = await run("docker", ["port", id, "22"]);
  const port = Number(mapped.stdout.trim().split("\n")[0].split(":").pop());
  const sh = async (script: string) =>
    (await run("docker", ["exec", id, "sh", "-c", script])).stdout;
  for (let i = 0; i < 50; i++) {
    const up = await sh("cat /proc/net/tcp /proc/net/tcp6").catch(() => "");
    if (/:0016 0+:0000 0A/.test(up)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    distro,
    port,
    sh,
    logs: async () => {
      const out = await run("docker", ["logs", id]);
      return out.stdout + out.stderr;
    },
    stop: async () => {
      await run("docker", ["rm", "-f", id]).catch(() => undefined);
    },
  };
}
