/**
 * Every call a sandboxed plugin can make goes through one gate, wherever its
 * handler lives: the token is resolved first, then the call runs as that user
 * on the plugin's own ctx, which checks the capability. This pins the list of
 * calls and the places that may decide anything.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const checked = vi.hoisted(() => vi.fn(async () => false));
vi.mock("../../../plugins/permissions.js", () => ({ hasCapability: checked }));

const sql = vi.hoisted(() => ({ run: vi.fn(), batch: vi.fn() }));
vi.mock("../../../plugins/sandbox/db-exec.js", () => ({
  runPluginSql: sql.run,
  runPluginSqlBatch: sql.batch,
}));

import { PluginBridge } from "../../../plugins/sandbox/bridge.js";
import {
  Endpoint,
  type Transport,
  type Wire,
} from "../../../plugins/sandbox/rpc.js";
import { SandboxTokenStore } from "../../../plugins/sandbox/tokens.js";

const SANDBOX = path.join(import.meta.dirname, "../../../plugins/sandbox");

function start() {
  const handle = vi.spyOn(Endpoint.prototype, "handle");
  const replies: Wire[] = [];
  const toHost: Array<(m: Wire) => void> = [];
  const transport: Transport = {
    send: (m) => replies.push(m),
    onMessage: (h) => toHost.push(h),
  };
  const touched = vi.fn();
  const ctx = {
    fetch: touched,
    hosts: { get: touched },
    secrets: { get: touched },
    registry: { provide: touched, revoke: touched },
    schedule: { every: touched, after: touched },
  };
  new PluginBridge(transport, {
    manifest: {
      id: "docker",
      capabilities: ["sync:provide"],
      sandbox: {},
    } as never,
    ctx: ctx as never,
    tokens: new SandboxTokenStore(),
    dialect: "sqlite",
  });
  const names = handle.mock.calls.map(([name]) => name);
  handle.mockRestore();
  const send = async (id: number, m: string, k?: string) => {
    toHost.forEach((h) => h({ t: "call", id, m, a: [], k } as Wire));
    await vi.waitFor(() =>
      expect(replies.some((r) => (r as { id?: number }).id === id)).toBe(true),
    );
    return replies.find((r) => (r as { id?: number }).id === id) as Wire & {
      e?: { code?: string };
    };
  };
  return { names, send, touched };
}

function sources(): Array<[string, string]> {
  return fs
    .readdirSync(SANDBOX, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .map((name) => [name, fs.readFileSync(path.join(SANDBOX, name), "utf8")]);
}

/** The files that hold a match, one entry per match. */
function uses(pattern: RegExp): string[] {
  return sources().flatMap(([name, text]) =>
    [...text.matchAll(pattern)].map(() => name),
  );
}

describe("the plugin call gate", () => {
  it("registers each call once, and only these", () => {
    const { names } = start();
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toMatchInlineSnapshot(`
      [
        "audit.exportBatches.close",
        "audit.exportBatches.next",
        "audit.exportBatches.open",
        "ctx.auth.completeRedirectLogin",
        "ctx.auth.registerKeyboardInteractiveHandler",
        "ctx.auth.registerLoginMethod",
        "ctx.auth.registerSshAuthProvider",
        "ctx.fetch",
        "ctx.hosts.get",
        "ctx.operations.approvals.decide",
        "ctx.operations.runs.cancel",
        "ctx.operations.runs.undo",
        "ctx.process.run",
        "ctx.registry.provide",
        "ctx.registry.revoke",
        "ctx.schedule.after",
        "ctx.schedule.every",
        "ctx.schedule.keepAwake",
        "ctx.secrets.get",
        "db.batch",
        "db.client",
        "db.define",
        "db.query",
        "db.refs",
        "desktop.local.fs.openDownload",
        "desktop.local.fs.openRead",
        "desktop.local.pluginFetch",
        "desktop.local.pty.spawn",
        "hosts.locks.provide",
        "hosts.locks.update",
        "hosts.status.provide",
        "http.route",
        "http.router",
        "log",
        "rbac.check",
        "services.asUser",
        "services.call",
        "services.get",
        "sftp.call",
        "sftp.end",
        "sftp.read",
        "sftp.write",
        "ssh.acceptTcp",
        "ssh.channel",
        "ssh.connect",
        "ssh.end",
        "ssh.exec",
        "ssh.forwardIn",
        "ssh.forwardOut",
        "ssh.jumpChain",
        "ssh.openTransport",
        "ssh.prepare",
        "ssh.rejectTcp",
        "ssh.sftp",
        "ssh.shell",
        "ssh.transports.provide",
        "ssh.unforwardIn",
        "ssh.verifyHostKey",
        "ssh.withConnection",
        "stream.close",
        "stream.noDelay",
        "sync.host.accounts.activeId",
        "sync.host.accounts.create",
        "sync.host.accounts.list",
        "sync.host.accounts.remove",
        "sync.host.accounts.setActive",
        "sync.host.alerts.send",
        "sync.host.desktop.applyProxy",
        "sync.host.desktop.connectionOrigin",
        "sync.host.entities.ensureCore",
        "sync.host.entities.get",
        "sync.host.entities.idsOf",
        "sync.host.entities.list",
        "sync.host.entities.onChanged",
        "sync.host.entities.onLocalWrite",
        "sync.host.feed.applyPush",
        "sync.host.feed.changes",
        "sync.host.feed.listen",
        "sync.host.feed.parsePushOps",
        "sync.host.feed.withUserLock",
        "sync.host.hosts.findForSync",
        "sync.host.hosts.statusBySyncId",
        "sync.host.http.fetch",
        "sync.host.http.json",
        "sync.host.http.normalizeServerUrl",
        "sync.host.info.appName",
        "sync.host.links.create",
        "sync.host.links.get",
        "sync.host.links.list",
        "sync.host.links.remove",
        "sync.host.links.update",
        "sync.host.plugins.lastRemote",
        "sync.host.plugins.listForDesktop",
        "sync.host.plugins.localNames",
        "sync.host.plugins.mirror",
        "sync.host.plugins.sendPackage",
        "sync.host.replica.conflicts.delete",
        "sync.host.replica.conflicts.get",
        "sync.host.replica.conflicts.list",
        "sync.host.replica.conflicts.save",
        "sync.host.replica.counts",
        "sync.host.replica.deleteRow",
        "sync.host.replica.loadRow",
        "sync.host.replica.loadRows",
        "sync.host.replica.orderSelfReferences",
        "sync.host.replica.records.clearErrors",
        "sync.host.replica.records.deleteForUser",
        "sync.host.replica.records.list",
        "sync.host.replica.records.listErrors",
        "sync.host.replica.records.put",
        "sync.host.replica.records.setError",
        "sync.host.replica.regenerateSyncIds",
        "sync.host.replica.removeSharedCopies",
        "sync.host.replica.resolvers",
        "sync.host.replica.wipe",
        "sync.host.replica.writeRow",
        "sync.host.sessions.authenticate",
        "sync.host.sessions.clearCookie",
        "sync.host.sessions.find",
        "sync.host.sessions.findUser",
        "sync.host.sessions.issueDesktop",
        "sync.host.sessions.revoke",
        "sync.host.sessions.setCookie",
        "sync.host.sessions.verify",
        "sync.host.snapshot",
        "sync.provide",
        "ws.route",
        "ws.upgrade",
      ]
    `);
  });

  it("refuses a made up token on every call before anything runs", async () => {
    const { names, send, touched } = start();
    let id = 0;
    for (const name of names) {
      const reply = await send(++id, name, "not-a-token");
      expect([name, reply.t, reply.e?.code]).toEqual([
        name,
        "err",
        "SANDBOX_TOKEN",
      ]);
    }
    expect(touched).not.toHaveBeenCalled();
    expect(sql.run).not.toHaveBeenCalled();
    expect(sql.batch).not.toHaveBeenCalled();
    expect(checked).not.toHaveBeenCalled();
  });

  it("decides in one place", () => {
    // Who the call is for, whether it may see secrets, and which SQL runs.
    expect(uses(/tokens\.resolve\(/g)).toEqual(["bridge-core.ts"]);
    // The supervisor asks once more, for the memory limit at start.
    expect(
      uses(/\bhasCapability\(/g).filter((name) => name !== "supervisor.ts"),
    ).toEqual(["bridge-core.ts"]);
    expect(uses(/= checkPluginSql\(/g)).toEqual(["calls/database.ts"]);
    expect(uses(/return runPluginSql(Batch)?\(/g)).toEqual([
      "calls/database.ts",
      "calls/database.ts",
    ]);
    expect(uses(/side: "h",/g)).toEqual(["bridge-core.ts"]);
  });
});
