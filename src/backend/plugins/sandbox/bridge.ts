/**
 * Serves one sandboxed plugin's ctx calls from the real PluginContext core
 * built for it.
 *
 * Core keeps every check it has today (capabilities, RBAC, audit, the actor),
 * because each call lands on the same ctx object an in-process plugin gets.
 * What the bridge adds:
 *   - the actor comes from a token core minted, never from the plugin;
 *   - only plain data, functions and streams cross (strict marshalling), so a
 *     database client or an ssh2 client never reaches the plugin;
 *   - paths that would hand out a live object go through their own handlers
 *     (database, SSH, HTTP, sockets, fetch) or are refused;
 *   - secret fields are stripped from host and SSH results unless the plugin
 *     holds credentials:read;
 *   - schedules, event topics and registry keys must be declared in the
 *     manifest's sandbox block.
 */
import { DurableRegistrations } from "./durable.js";
import { cachedExtraCaCertificates } from "../../network/extra-ca.js";
import { type Transport } from "./rpc.js";
import { SandboxError, scrubSecrets } from "./bridge-values.js";
import {
  SPECIAL_PATHS,
  SECRET_SCRUB_PREFIXES,
  COPIED_VALUES,
  ctxFunctionPaths,
  isRefusedPath,
  lookup,
  readPath,
} from "./bridge-paths.js";
import {
  type BridgeOptions,
  BridgeCore,
  MAX_PENDING_TIMERS,
} from "./bridge-core.js";
import { installHttpCalls } from "./calls/http.js";
import { installLoginCalls } from "./calls/login.js";
import { installOperationCalls } from "./calls/operations.js";
import { installSocketCalls } from "./calls/sockets.js";
import { installDatabaseCalls } from "./calls/database.js";
import { installSshCalls } from "./calls/ssh.js";
import { installSftpCalls } from "./calls/sftp.js";
import { installSshTransportCalls } from "./calls/ssh-transport.js";
import { installHostCalls } from "./calls/hosts.js";
import { installDesktopCalls } from "./calls/desktop.js";
import { installServiceCalls } from "./calls/services.js";

/**
 * One per running plugin process. Created by the supervisor for each start,
 * thrown away when the process exits.
 */
export class PluginBridge extends BridgeCore {
  constructor(transport: Transport, options: BridgeOptions) {
    super(transport, options);
    this.installGeneric();
    installHttpCalls(this);
    installSocketCalls(this);
    installLoginCalls(this);
    installOperationCalls(this);
    installDatabaseCalls(this);
    installSshCalls(this);
    installSftpCalls(this);
    installSshTransportCalls(this);
    installHostCalls(this);
    installDesktopCalls(this);
    installServiceCalls(this);
  }

  /** What the child needs to build its ctx. */
  initConfig(entryUrl: string): Record<string, unknown> {
    const all = ctxFunctionPaths(this.ctx);
    const functions = all.filter((dotted) => !isRefusedPath(dotted));
    const refused = all
      .filter((dotted) => isRefusedPath(dotted))
      .map((dotted) => [dotted, isRefusedPath(dotted)]);
    const values: Record<string, unknown> = {};
    for (const dotted of COPIED_VALUES) {
      const value = readPath(this.ctx, dotted);
      if (value !== undefined) values[dotted] = value;
    }
    return {
      pluginId: this.pluginId,
      entryUrl,
      functions,
      refused,
      values,
      manifest: this.manifest,
      dialect: this.dialect,
      extraCaCertificates: cachedExtraCaCertificates(),
    };
  }

  // ---- generic ctx methods ----

  private installGeneric(): void {
    for (const dotted of ctxFunctionPaths(this.ctx)) {
      if (SPECIAL_PATHS.has(dotted)) continue;
      const refused = isRefusedPath(dotted);
      if (refused) {
        this.endpoint.handle(`ctx.${dotted}`, () => {
          throw new SandboxError(
            `ctx.${dotted} is not available to sandboxed plugins: ${refused}`,
            "SANDBOX_UNSUPPORTED",
            501,
          );
        });
        continue;
      }
      const scrub = SECRET_SCRUB_PREFIXES.some((p) => dotted.startsWith(p));
      this.endpoint.handle(`ctx.${dotted}`, async (args) => {
        this.checkDeclared(dotted, args);
        if (this.durable && DurableRegistrations.handles(dotted)) {
          return this.durable.register(dotted, args);
        }
        if (
          this.durable &&
          dotted === "registry.revoke" &&
          (await this.durable.revoke(String(args[0])))
        ) {
          return true;
        }
        const { fn, self } = lookup(this.ctx, dotted);
        let callArgs = args;
        if (dotted === "registry.provide") {
          this.provided.set(String(args[0]), args[1]);
        }
        if (dotted === "registry.revoke") {
          const key = String(args[0]);
          callArgs = [key, this.provided.get(key)];
          this.provided.delete(key);
        }
        if (dotted === "schedule.after" && typeof args[1] === "function") {
          return this.scheduleAfter(fn, self, args);
        }
        const result = await fn.apply(self, callArgs);
        if (scrub && !(await this.mayReadCredentials())) {
          return scrubSecrets(result);
        }
        return result;
      });
    }
  }

  /** Counts a one-off job until it ran or was cancelled. */
  private scheduleAfter(
    fn: (...args: unknown[]) => unknown,
    self: unknown,
    args: unknown[],
  ): () => void {
    if (this.pendingTimers >= MAX_PENDING_TIMERS) {
      throw new SandboxError(
        `ctx.schedule.after has ${MAX_PENDING_TIMERS} jobs waiting already`,
        "SANDBOX_LIMIT",
        429,
      );
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      this.pendingTimers--;
    };
    const job = args[1] as () => unknown;
    this.pendingTimers++;
    const cancel = fn.apply(self, [
      args[0],
      () => {
        finish();
        return job();
      },
    ]) as () => void;
    return () => {
      finish();
      cancel();
    };
  }

  /** Schedules, event topics and registry keys must be in the manifest. */
  private checkDeclared(dotted: string, args: unknown[]): void {
    if (dotted === "schedule.every") {
      const options = (args[2] ?? {}) as { id?: unknown };
      const id = typeof options.id === "string" ? options.id : "";
      if (!this.declaredSchedules.has(id)) {
        throw new SandboxError(
          `ctx.schedule.every needs an id listed in the manifest's sandbox.schedules (got "${id}")`,
          "SANDBOX_UNDECLARED",
          400,
        );
      }
    }
    if (dotted === "events.on") {
      const topic = String(args[0]);
      if (!this.declaredEvents.has(topic)) {
        throw new SandboxError(
          `ctx.events.on("${topic}") needs the topic listed in the manifest's sandbox.events`,
          "SANDBOX_UNDECLARED",
          400,
        );
      }
    }
    if (dotted === "registry.provide") {
      const key = String(args[0]);
      if (!this.declaredRegistry.has(key)) {
        throw new SandboxError(
          `ctx.registry.provide("${key}") needs the key listed in the manifest's sandbox.registry`,
          "SANDBOX_UNDECLARED",
          400,
        );
      }
    }
  }
}
