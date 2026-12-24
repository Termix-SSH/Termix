/**
 * termix-recover: break glass from a shell on the server. It hands a request
 * to the running server through DATA_DIR/.recovery and prints the answer.
 *
 *   termix-recover list-admins
 *   termix-recover reset-second-factor <username>
 *   termix-recover revoke-sessions <username>
 *   termix-recover revoke-sessions --all
 *   termix-recover allow-all-addresses
 *
 * restore is the exception: it works on the data folder itself, so it also
 * helps when the server does not start (recovery/restore.ts).
 *
 *   termix-recover restore <file> [--replace]
 *
 * move-database also works on its own, while the server is stopped
 * (recovery/move.ts).
 *
 *   termix-recover move-database <url | sqlite>
 */

import { askServer } from "./ask-server.js";

const WAIT_MS = 30_000;

const USAGE = `Usage:
  termix-recover list-admins
  termix-recover reset-second-factor <username>
  termix-recover revoke-sessions <username>
  termix-recover revoke-sessions --all
  termix-recover allow-all-addresses
  termix-recover restore <file> [--replace] [--passphrase-file <file>] [--key-file <file>]
  termix-recover move-database <url | sqlite> [--url-file <file>] [--ssl <require | no-verify>] [--skip-removed-plugins]`;

export interface ParsedArgs {
  command:
    | "list-admins"
    | "reset-second-factor"
    | "revoke-sessions"
    | "allow-all-addresses";
  username?: string;
  all?: boolean;
}

export function parseArgs(argv: string[]): ParsedArgs | null {
  const [command, target] = argv;
  if (
    (command === "list-admins" || command === "allow-all-addresses") &&
    argv.length === 1
  ) {
    return { command };
  }
  if (command === "reset-second-factor" && target && argv.length === 2) {
    return { command, username: target };
  }
  if (command === "revoke-sessions" && target && argv.length === 2) {
    return target === "--all"
      ? { command, all: true }
      : { command, username: target };
  }
  return null;
}

export async function main(
  argv: string[],
  options: { dataDir?: string; waitMs?: number } = {},
): Promise<number> {
  const dataDir = options.dataDir ?? (process.env.DATA_DIR || "./db/data");
  if (argv[0] === "restore") {
    const { parseRestoreArgs, runRestore } = await import("./restore.js");
    const args = parseRestoreArgs(argv.slice(1));
    if (args) {
      return runRestore(args, dataDir);
    }
  }
  if (argv[0] === "move-database") {
    const { parseMoveArgs, runMove } = await import("./move.js");
    const args = parseMoveArgs(argv.slice(1));
    if (args) return runMove(args, dataDir, options);
  }
  const parsed = parseArgs(argv);
  if (!parsed) {
    console.error(USAGE);
    return 2;
  }
  const result = await askServer(parsed, dataDir, options.waitMs ?? WAIT_MS);
  if (result === "gone") {
    console.error(
      "Termix did not answer. Make sure it is running, then try again. Run this as the user Termix runs as (in Docker: docker exec termix termix-recover ...).",
    );
    return 1;
  }
  (result.ok ? console.log : console.error)(result.message);
  for (const admin of result.admins ?? []) console.log(`  ${admin}`);
  return result.ok ? 0 : 1;
}

const invoked = process.argv[1] ?? "";
if (/recovery[\\/]cli\.(js|ts)$/.test(invoked)) {
  void main(process.argv.slice(2)).then((code) => process.exit(code));
}
