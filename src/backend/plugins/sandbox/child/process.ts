/**
 * What every part of the plugin process shares: the channel to core, who the
 * current call is for, and the config core sent.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import os from "node:os";
import { Endpoint, processTransport, type Transport } from "../rpc.js";
import { stdioTransport, STDIO_FLAG } from "../frames.js";

interface Store {
  token?: string;
  userId?: string;
}

export type AnyFn = (...args: unknown[]) => unknown;

type Dialect = "sqlite" | "postgres" | "mysql";

export interface InitConfig {
  pluginId: string;
  entryUrl: string;
  functions: string[];
  refused: [string, string][];
  values: Record<string, unknown>;
  manifest: {
    id: string;
    capabilities?: string[];
    sandbox?: {
      schedules?: { id: string }[];
      events?: string[];
      registry?: string[];
    };
  };
  dialect: Dialect;
  /** Extra root certificates core reads from NODE_EXTRA_CA_CERTS. */
  extraCaCertificates?: string[];
}

export const als = new AsyncLocalStorage<Store>();

let tableName: ((value: object) => string | undefined) | null = null;

/** Table objects cross by name once this is loaded. */
export async function loadTableNames(): Promise<void> {
  // Narrow imports: the package root costs over 100 MB of parse garbage.
  tableName = (await import("./table-name.js")).drizzleTableName;
}

export let config: InitConfig;

export function setConfig(next: InitConfig): void {
  config = next;
}

export const disposables: AnyFn[] = [];

// Below core, so a busy plugin can't starve the server. A process may always
// lower its own priority.
try {
  os.setPriority(10);
} catch {
  // not fatal
}

process.on("unhandledRejection", (reason) => {
  const message =
    reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
  console.error(`Unhandled rejection: ${message}`);
});

/**
 * The fork channel, or on the desktop frames over stdin and stdout. There
 * stdout belongs to the channel, so anything the plugin prints goes to
 * stderr (still the plugin's log).
 */
function openTransport(): Transport {
  if (!process.argv.includes(STDIO_FLAG)) return processTransport(process);
  const stdout = process.stdout;
  const write = stdout.write.bind(stdout);
  stdout.write = process.stderr.write.bind(process.stderr) as typeof write;
  return stdioTransport(process.stdin, { write }, () => process.exit(0));
}

const transport = openTransport();

export const endpoint = new Endpoint(transport, {
  side: "c",
  outboundToken: () => als.getStore()?.token,
  inbound: (token, run, userId) =>
    token === undefined ? run() : als.run({ token, userId }, run),
  // A Drizzle table crosses by name; core swaps in its own copy.
  marshalHook: (value) => {
    const name = tableName?.(value);
    return name ? { $table: name.toLowerCase() } : undefined;
  },
});

/**
 * A call result that works both ways a plugin may use it: awaited for a
 * value, or called straight away when the real API returns a dispose
 * function synchronously.
 */
export function hybrid(promise: Promise<unknown>, path: string): AnyFn {
  promise.catch((error) => {
    console.error(`ctx.${path} failed: ${(error as Error).message}`);
  });
  const fn = ((...args: unknown[]) => {
    const disposed = promise.then((value) =>
      typeof value === "function" ? (value as AnyFn)(...args) : undefined,
    );
    void disposed.catch((error) => {
      console.error(`ctx.${path} dispose failed: ${(error as Error).message}`);
    });
    return disposed;
  }) as AnyFn & { then: unknown; catch: unknown; finally: unknown };
  fn.then = promise.then.bind(promise);
  fn.catch = promise.catch.bind(promise);
  fn.finally = promise.finally.bind(promise);
  return fn;
}

export function setPath(
  target: Record<string, unknown>,
  dotted: string,
  value: unknown,
) {
  const parts = dotted.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    node[part] ??= {};
    node = node[part] as Record<string, unknown>;
  }
  node[parts[parts.length - 1]] = value;
}
