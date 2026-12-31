// The compose service a container belongs to, read from its labels.
import { shellQuote } from "../../hosts/scripts/index.js";
import { containerCommand, type DockerCli } from "./docker-cli.js";

const PROJECT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const SERVICE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,126}$/;

export interface ComposeTarget {
  project: string;
  service: string;
  workingDir: string;
  configFiles: string[];
}

export function composeTargetOf(
  labels: Record<string, string> | null | undefined,
): ComposeTarget | null {
  if (!labels) return null;
  const project = labels["com.docker.compose.project"] ?? "";
  const service = labels["com.docker.compose.service"] ?? "";
  const workingDir = labels["com.docker.compose.project.working_dir"] ?? "";
  const files = (labels["com.docker.compose.project.config_files"] ?? "")
    .split(",")
    .map((file) => file.trim())
    .filter(Boolean);
  if (!PROJECT_RE.test(project) || !SERVICE_RE.test(service)) return null;
  if (!workingDir.startsWith("/")) return null;
  if (files.some((file) => !file.startsWith("/"))) return null;
  return { project, service, workingDir, configFiles: files };
}

/** `cd` to the project and its compose command, ready for a verb. */
export function composeBase(
  cli: DockerCli,
  target: ComposeTarget,
  env = "",
): string {
  const files = target.configFiles
    .map((file) => `-f ${shellQuote(file)}`)
    .join(" ");
  return `cd ${shellQuote(target.workingDir)} && ${containerCommand(
    cli,
    `compose -p ${target.project} ${files}`.trim(),
    false,
    env,
  )}`;
}
