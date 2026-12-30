// Finds the container Termix itself runs in, so it is never taken down halfway.
import { readFileSync } from "node:fs";
import { containerCommand } from "./docker-cli.js";
import { runCommand } from "./stack-io.js";
import type { DockerSession } from "./sessions.js";

/**
 * Docker and Podman mount these files from a folder named by the container's
 * id. A host that only runs containers lists their folders too, so only what
 * is mounted over our own /etc counts.
 */
const OWN_MOUNT =
  /containers\/([0-9a-f]{64})\/(?:userdata\/)?(?:hostname|resolv\.conf) \/etc\/(?:hostname|resolv\.conf) /;

export function containerIdIn(mountinfo: string): string | null {
  return OWN_MOUNT.exec(mountinfo)?.[1] ?? null;
}

let own: string | null | undefined;

export function ownContainerId(): string | null {
  if (own === undefined) {
    try {
      own = containerIdIn(readFileSync("/proc/self/mountinfo", "utf8"));
    } catch {
      own = null;
    }
  }
  return own;
}

/** True for a short or full id of the container Termix runs in. */
export function runsTermix(id: unknown): boolean {
  const mine = ownContainerId();
  return (
    !!mine && typeof id === "string" && id.length >= 12 && mine.startsWith(id)
  );
}

export const SELF_REFUSAL =
  "Termix runs here. Doing this from Termix would stop it halfway, so run it on the host.";

/** Termix's compose project and service, when it runs on the session's host. */
export async function ownService(
  session: DockerSession,
): Promise<{ project: string; service: string } | null> {
  const id = ownContainerId();
  if (!id) return null;
  const label = (name: string) =>
    `{{index .Config.Labels "com.docker.compose.${name}"}}`;
  const result = await runCommand(
    session,
    containerCommand(
      session.cli,
      `inspect --format '${label("project")}|${label("service")}' ${id}`,
    ),
  );
  const [project, service = ""] = result.output.trim().split("|");
  return result.code === 0 && project ? { project, service } : null;
}
