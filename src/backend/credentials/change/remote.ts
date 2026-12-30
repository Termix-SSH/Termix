/** What a change does on a host, over a connection that is already open. */
import type { Client } from "ssh2";
import { detectHostPlatform } from "../../hosts/commands.js";
import { runExec, type ExecClient } from "../../hosts/connect/run-exec.js";
import { posixScript } from "../../hosts/scripts/shell.js";
import {
  addKeyScript,
  dropKeyScript,
  inspectScript,
  restoreHashScript,
  setPasswordScript,
} from "./posix-scripts.js";
import {
  keyParts,
  NO_KEY,
  RemoteError,
  type HostFacts,
  type KeyParts,
  type Login,
  type RemoteFailure,
} from "./types.js";
import {
  WINDOWS_ADD_KEY,
  WINDOWS_DROP_KEY,
  WINDOWS_INSPECT,
  WINDOWS_SET_PASSWORD,
  windowsScript,
} from "./windows-scripts.js";

const SCRIPT_TIMEOUT_MS = 45_000;
const KEY_COMMENT = "termix";

const FAILURES = new Set<string>([
  "keys-write",
  "keys-off",
  "new-key-missing",
  "policy",
  "too-soon",
  "password-tool",
  "no-root",
] satisfies RemoteFailure[]);

/** Only the known words leave here, never what a tool on the host printed. */
async function run(
  client: Client,
  script: { command: string; stdin: string },
  /** Filled also when the script fails half way. */
  out = new Map<string, string>(),
): Promise<Map<string, string>> {
  const { stdout, timedOut } = await runExec(
    client as unknown as ExecClient,
    script.command,
    { stdin: script.stdin, timeoutMs: SCRIPT_TIMEOUT_MS },
  );
  for (const line of stdout.split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq > 0) out.set(line.slice(0, eq), line.slice(eq + 1));
  }
  const failure = out.get("fail");
  if (failure) {
    throw new RemoteError(
      FAILURES.has(failure) ? (failure as RemoteFailure) : "no-shell",
    );
  }
  if (!out.has("end")) throw new RemoteError(timedOut ? "timeout" : "no-shell");
  return out;
}

export class RemoteLogin {
  /** The hash that was there before, only ever kept in memory. */
  private hash = "";

  private constructor(
    private readonly client: Client,
    private readonly windows: boolean,
    private sudoPassword: string,
  ) {}

  static async open(
    client: Client,
    sudoPassword: string | null | undefined,
  ): Promise<RemoteLogin> {
    const platform = await detectHostPlatform(client);
    const usable = sudoPassword && !/[\r\n\0]/.test(sudoPassword);
    return new RemoteLogin(
      client,
      platform === "windows",
      usable ? sudoPassword : "",
    );
  }

  async inspect(fresh: Login, old: Login): Promise<HostFacts> {
    const [next, last] = [keyParts(fresh.publicKey), keyParts(old.publicKey)];
    const out = await run(
      this.client,
      this.windows
        ? windowsScript(WINDOWS_INSPECT, {
            newType: next.type,
            newBody: next.body,
            oldType: last.type,
            oldBody: last.body,
          })
        : posixScript(inspectScript(next, last), this.sudoPassword),
    );
    const on = (key: string) => out.get(key) === "1";
    const passwords = out.get("passwords");
    return {
      platform: this.windows ? "windows" : "posix",
      os: out.get("os") ?? "",
      user: out.get("user") ?? "",
      root: (out.get("root") ?? "") as HostFacts["root"],
      local: on("local"),
      hasNewKey: on("new"),
      hasOldKey: on("old"),
      keysOff: on("keysoff"),
      keysWritable: on("writable"),
      // "publickey password" is a choice, "publickey,password" is two steps.
      secondStep:
        on("secondstep") ||
        (out.get("methods") ?? "")
          .split(/\s+/)
          .some((method) => method.includes(",")),
      passwordLogin: passwords
        ? passwords === "yes" || out.get("prompts") === "yes"
        : null,
      lockout: on("lockout"),
      minDays: Number(out.get("mindays")) || 0,
      openHome: on("openhome"),
      canSetPassword:
        on("settool") && (this.windows || out.get("os") === "Linux"),
    };
  }

  /**
   * Answers false when the key was there already. The options in front of the
   * old key are kept. A key keeps its own comment unless Termix changes it.
   */
  async addKey(
    fresh: Pick<Login, "publicKey">,
    old: Pick<Login, "publicKey"> | null,
  ): Promise<boolean> {
    const next = keyParts(fresh.publicKey);
    const last = keyParts(old?.publicKey);
    const line = old
      ? `${next.type} ${next.body} ${KEY_COMMENT}`
      : (fresh.publicKey ?? "").trim();
    const out = await run(
      this.client,
      this.windows
        ? windowsScript(WINDOWS_ADD_KEY, {
            newType: next.type,
            newBody: next.body,
            oldType: last.type,
            oldBody: last.body,
            line,
          })
        : posixScript(addKeyScript(next, last, line), this.sudoPassword),
    );
    return out.get("had") !== "1";
  }

  /** Answers whether the key was there to take out. */
  async dropKey(gone: Login, keep: Login | null): Promise<boolean> {
    const key = keyParts(gone.publicKey);
    const kept: KeyParts | null = keep ? keyParts(keep.publicKey) : null;
    const out = await run(
      this.client,
      this.windows
        ? windowsScript(WINDOWS_DROP_KEY, {
            goneType: key.type,
            goneBody: key.body,
            keepType: (kept ?? NO_KEY).type,
            keepBody: (kept ?? NO_KEY).body,
          })
        : posixScript(dropKeyScript(key, kept), this.sudoPassword),
    );
    return out.get("old") === "1";
  }

  async setPassword(next: string, current: string | null): Promise<void> {
    const out = new Map<string, string>();
    try {
      await run(
        this.client,
        this.windows
          ? windowsScript(WINDOWS_SET_PASSWORD, {
              next,
              current: current ?? "",
            })
          : posixScript(
              setPasswordScript(next, current ?? ""),
              this.sudoPassword,
            ),
        out,
      );
    } finally {
      this.hash ||= out.get("hash") ?? "";
    }
    // sudo asks for the login's own password, which is the new one by now.
    if (this.sudoPassword) this.sudoPassword = next;
  }

  /**
   * Undoes setPassword. `current` is the password that was just set, `old`
   * the one before, when it is known.
   */
  async restorePassword(current: string, old: string | null): Promise<void> {
    if (this.hash) {
      try {
        await run(
          this.client,
          posixScript(restoreHashScript(this.hash), this.sudoPassword),
        );
        return;
      } catch (error) {
        if (!old) throw error;
      }
    }
    if (!old) throw new RemoteError("no-root");
    await run(
      this.client,
      this.windows
        ? windowsScript(WINDOWS_SET_PASSWORD, { next: old, current })
        : posixScript(setPasswordScript(old, current), this.sudoPassword),
    );
  }
}
