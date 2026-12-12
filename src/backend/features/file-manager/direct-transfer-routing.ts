import { trimEnd } from "./trim.js";
export interface DirectTransferEndpoint {
  host: string;
  port: number;
  username: string;
}

/**
 * The host and user go on an ssh command line, so a value that ssh could
 * read as an option, or that holds spaces or control characters, is refused.
 */
export function isUsableDirectEndpoint(
  endpoint: DirectTransferEndpoint,
): boolean {
  const plain = (value: string) =>
    value.length > 0 &&
    value.length <= 255 &&
    !value.startsWith("-") &&
    !/\s/.test(value) &&
    ![...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
  return (
    plain(endpoint.username) &&
    plain(endpoint.host) &&
    /^[A-Za-z0-9.:%_[\]-]+$/.test(endpoint.host) &&
    Number.isInteger(endpoint.port) &&
    endpoint.port > 0 &&
    endpoint.port <= 65535
  );
}

const DIRECT_TRANSFER_MIN_IMPROVEMENT = 0.2;
const DIRECT_TRANSFER_MIN_BYTES = 32 * 1024 * 1024;

export function shouldBenchmarkDirectTransfer(totalBytes: number): boolean {
  return totalBytes >= DIRECT_TRANSFER_MIN_BYTES;
}

export function quoteShell(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function formatHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function buildDirectSshCommand(endpoint: DirectTransferEndpoint): string {
  const target = `${endpoint.username}@${formatHost(endpoint.host)}`;
  return [
    "ssh",
    "-o BatchMode=yes",
    "-o ConnectTimeout=5",
    "-o StrictHostKeyChecking=yes",
    `-p ${endpoint.port}`,
    quoteShell(target),
  ].join(" ");
}

export function buildDirectProbeCommand(
  endpoint: DirectTransferEndpoint,
): string {
  return `${buildDirectSshCommand(endpoint)} ${quoteShell("command -v rsync >/dev/null")}`;
}

export function buildDirectRsyncCommand(
  endpoint: DirectTransferEndpoint,
  sourcePaths: string[],
  destPath: string,
  destIsDirectory: boolean,
): string {
  const sshTransport = buildDirectSshCommand(endpoint).replace(/ '[^']+'$/, "");
  const targetHost = `${endpoint.username}@${formatHost(endpoint.host)}`;
  const targetPath = destIsDirectory
    ? `${trimEnd(destPath) || "/"}/`
    : destPath;
  const sources = sourcePaths.map(quoteShell).join(" ");
  const target = quoteShell(`${targetHost}:${targetPath}`);

  return [
    "rsync -a --partial --append-verify --protect-args --info=progress2",
    `-e ${quoteShell(sshTransport)}`,
    "--",
    sources,
    target,
  ].join(" ");
}

export function shouldUseDirectTransfer(
  directMs: number,
  relayMs: number,
  minImprovement = DIRECT_TRANSFER_MIN_IMPROVEMENT,
): boolean {
  if (directMs <= 0 || relayMs <= 0) return false;
  return directMs <= relayMs * (1 - minImprovement);
}
