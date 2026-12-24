/**
 * termix-recover move-database: moves a stopped server from SQLite, Postgres
 * or MySQL to another one of them.
 */

import { connectRemoteDatabase } from "../database/db/connect.js";
import {
  resolveDatabaseDialect,
  type DatabaseDialect,
} from "../database/db/dialect.js";
import { setGlobalLogLevel } from "../logging/logger.js";
import { isEmbeddedBackend } from "../http/embedded-host.js";
import {
  moveDatabase,
  type MoveResult,
} from "../server-backup/move-database.js";
import { BackupProblem } from "../server-backup/problem.js";
import { getLocalVersion } from "../utils/app-version.js";
import { getErrorMessage } from "../utils/error-message.js";
import { askServer } from "./ask-server.js";
import {
  ask,
  closePool,
  endProgress,
  loadSettings,
  readSecret,
  showProgress,
} from "./terminal.js";

/** A running server looks for requests every 5 seconds. */
const SERVER_ANSWERS_MS = 12_000;

export interface MoveArgs {
  /** "sqlite" or a database URL. */
  target?: string;
  urlFile?: string;
  ssl?: string;
  skipRemovedPlugins?: boolean;
}

export function parseMoveArgs(argv: string[]): MoveArgs | null {
  const parsed: MoveArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--skip-removed-plugins") parsed.skipRemovedPlugins = true;
    else if (arg === "--url-file" && argv[i + 1]) parsed.urlFile = argv[++i];
    else if (arg === "--ssl" && argv[i + 1]) parsed.ssl = argv[++i];
    else if (arg.startsWith("--") || parsed.target) return null;
    else parsed.target = arg;
  }
  return Boolean(parsed.target) !== Boolean(parsed.urlFile) ? parsed : null;
}

const NAMES: Record<DatabaseDialect, string> = {
  sqlite: "SQLite",
  postgres: "PostgreSQL",
  mysql: "MySQL",
};

function dialectOf(url: string): DatabaseDialect | null {
  if (url.toLowerCase() === "sqlite") return "sqlite";
  if (/^postgres(ql)?:\/\//i.test(url)) return "postgres";
  return /^(mysql|mariadb):\/\//i.test(url) ? "mysql" : null;
}

/** Asked for when it is not in the URL, so it stays out of the process list. */
async function withPassword(url: string): Promise<string> {
  if (!process.stdin.isTTY) return url;
  const parsed = new URL(url);
  if (parsed.password || !parsed.username) return url;
  parsed.password = encodeURIComponent(
    await ask("Password of the new database: "),
  );
  return parsed.href;
}

/** For the terminal, where the admin puts the password in by hand. */
export function hidePassword(url: string): string {
  const [, scheme, rest] = /^([^:]+:\/\/)(.*)$/s.exec(url) ?? [];
  if (!scheme) return "<url>";
  const at = rest.lastIndexOf("@");
  const user = rest.slice(0, Math.max(at, 0));
  const colon = user.indexOf(":");
  const login = colon < 0 ? user : `${user.slice(0, colon)}:<password>`;
  const place = rest
    .slice(at + 1)
    .replace(/([?&][^=&]*pass[^=&]*=)[^&]*/gi, "$1<password>");
  return `${scheme}${login}${at < 0 ? "" : "@"}${place}`;
}

function printResult(
  result: MoveResult,
  from: DatabaseDialect,
  to: DatabaseDialect,
  url: string,
  ssl: string | undefined,
): void {
  const rows = result.tables.reduce((sum, table) => sum + table.rows, 0);
  for (const table of result.tables) {
    if (table.rows > 0) {
      console.log(
        `  ${table.name}: ${table.rows} rows, ${table.hash.slice(0, 16)}`,
      );
    }
  }
  console.log(
    `Everything is in ${NAMES[to]}: ${rows} rows in ${result.tables.length} tables, and each table is the same on both sides.`,
  );
  for (const { table, column, rows: count } of result.leftOut) {
    const why = table.startsWith("p_")
      ? "its plugin is not installed or no longer uses it"
      : "this version does not use it any more";
    console.log(
      `  Not moved, ${why}: ${column ? `${table}.${column}` : table} (${count} rows)`,
    );
  }
  for (const { table, column, rows: count } of result.changed) {
    console.log(
      `  Changed to fit ${NAMES[to]}: ${table}.${column} (${count} rows)`,
    );
  }
  for (const table of result.orphans) {
    console.log(
      `  ${table} has rows that belong to something deleted long ago. They were moved as they are.`,
    );
  }
  const settings =
    to === "sqlite"
      ? ["DATABASE_DIALECT=sqlite"]
      : [
          `DATABASE_DIALECT=${to}`,
          `DATABASE_URL=${hidePassword(url)}`,
          ...(ssl ? [`DATABASE_SSL=${ssl}`] : []),
        ];
  console.log(
    `\nNow change these where you set them for Termix (the compose file, or .env in the data folder):\n`,
  );
  for (const line of settings) console.log(`  ${line}`);
  const old = [
    ...(to === "sqlite" ? ["DATABASE_URL"] : []),
    ...(ssl ? [] : ["DATABASE_SSL"]),
  ].filter((name) => process.env[name]);
  if (old.length > 0) console.log(`  and remove ${old.join(" and ")}`);
  console.log(
    `\nKeep the data folder, it has the keys that open your passwords. Then start Termix. The old ${NAMES[from]} database was not changed, so putting the old settings back takes you back to it. Remove it once you are happy with the new one.`,
  );
}

/** Drizzle puts the whole statement in its message and the reason below it. */
function reason(error: unknown): string {
  const { cause } = error as { cause?: unknown };
  return getErrorMessage(cause instanceof Error ? cause : error);
}

export async function runMove(
  args: MoveArgs,
  dataDir: string,
  options: { waitMs?: number } = {},
): Promise<number> {
  const opened: unknown[] = [];
  try {
    let url: string;
    try {
      url = (args.urlFile ? readSecret(args.urlFile) : args.target!).trim();
    } catch {
      console.error(`Can't read ${args.urlFile}`);
      return 1;
    }
    const to = dialectOf(url);
    if (!to) {
      console.error(
        "Give a URL that starts with postgres:// or mysql://, or the word sqlite.",
      );
      return 2;
    }
    if (isEmbeddedBackend()) {
      console.error("The desktop app always uses SQLite.");
      return 1;
    }
    loadSettings(dataDir);
    if (!process.env.LOG_LEVEL) setGlobalLogLevel("warn");
    const from = resolveDatabaseDialect();

    console.log("Checking that Termix is stopped");
    const answer = await askServer(
      { command: "list-admins" },
      dataDir,
      options.waitMs ?? SERVER_ANSWERS_MS,
    );
    if (answer !== "gone") {
      console.error(
        "Termix is running. Stop it first, so nothing is saved in the old database while it is copied. In Docker: docker compose stop termix, then docker compose run --rm termix termix-recover move-database ...",
      );
      return 1;
    }

    const connect = async (
      dialect: DatabaseDialect,
      env: NodeJS.ProcessEnv,
    ) => {
      if (dialect === "sqlite") return undefined;
      const db = await connectRemoteDatabase(dialect, env);
      opened.push(db);
      return db;
    };
    if (to !== "sqlite") url = await withPassword(url);
    const result = await moveDatabase({
      dataDir,
      version: getLocalVersion() ?? "unknown",
      from: { dialect: from, db: await connect(from, process.env) },
      to: {
        dialect: to,
        db: await connect(to, { DATABASE_URL: url, DATABASE_SSL: args.ssl }),
      },
      skipRemovedPlugins: args.skipRemovedPlugins,
      onProgress: (step, percent) =>
        showProgress(step === "copying" ? "Copying" : "Comparing", percent),
    });
    endProgress();
    printResult(result, from, to, url, args.ssl);
    return 0;
  } catch (error) {
    endProgress();
    console.error(
      error instanceof BackupProblem
        ? error.message
        : `The move failed: ${reason(error)}`,
    );
    console.error("The old database was not changed.");
    return 1;
  } finally {
    for (const db of opened) await closePool(db).catch(() => {});
  }
}
