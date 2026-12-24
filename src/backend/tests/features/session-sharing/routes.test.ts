import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { core } from "./fake-core.js";

vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../database/repositories/factory.js", () =>
  import("./fake-core.js").then((m) => m.repositoryFactory),
);
vi.mock("../../../audit/audit-logger.js", () =>
  import("./fake-core.js").then((m) => m.auditLogger),
);
vi.mock("../../../plugins/service-registry.js", () =>
  import("./fake-core.js").then((m) => m.serviceRegistry),
);
vi.mock("../../../plugins/settings.js", () =>
  import("./fake-core.js").then((m) => m.pluginSettings),
);

const { manifest } =
  await import("../../../features/session-sharing/manifest.js");
const { migrations } =
  await import("../../../features/session-sharing/migrations.js");
const { resetRateLimits } = await import("../../../http/rate-limit.js");
const feature = await import("../../../features/session-sharing/index.js");
const { admitViewer } =
  await import("../../../features/session-sharing/visits.js");

let server: FeatureServer;

beforeEach(async () => {
  resetRateLimits();
  core.reset();
  core.open("s1");
  server = await startFeature({
    manifest,
    migrations,
    load: async () => feature,
    users: ["owner", "anna", "bob"],
    before: (sqlite) =>
      sqlite.exec("INSERT INTO ssh_data (id, name) VALUES (1, 'web-01')"),
  });
  server.ctx.permissions.has = async (userId, permission) =>
    permission === "use" ? !core.barred.has(userId) : core.admins.has(userId);
  server.ctx.permissions.usersWith = async () =>
    new Set(["owner", "anna", "bob"].filter((id) => !core.barred.has(id)));
});
afterEach(() => server.close());

const as = (user: string, method: string, path: string, body?: unknown) =>
  server.request(method, path, { user, body });
const share = async (body: Record<string, unknown> = {}, user = "owner") =>
  as(user, "POST", "/create", {
    hostId: 1,
    sessionId: "s1",
    protocol: "ssh",
    shareType: "link",
    ...body,
  });
const resolve = (token: string, password?: string) =>
  password === undefined
    ? as("", "GET", `/resolve/${token}`)
    : as("", "POST", `/resolve/${token}`, { password });
const actions = () => core.audits.map((entry) => entry.action);

describe("making a share", () => {
  it("is view only for one hour unless asked otherwise", async () => {
    const before = Date.now();
    const { status, body } = await share();
    expect(status).toBe(200);
    const hours = (Date.parse(body.expiresAt) - before) / 3_600_000;
    expect(hours).toBeGreaterThan(0.99);
    expect(hours).toBeLessThan(1.01);
    const opened = await resolve(body.linkToken);
    expect(opened.body.permissionLevel).toBe("read-only");
  });

  it("never lasts for ever", async () => {
    const { body } = await share({ expiryHours: 1e9 });
    expect(Date.parse(body.expiresAt) - Date.now()).toBeLessThanOrEqual(
      30 * 24 * 3_600_000,
    );
    for (const expiryHours of ["never", Infinity, null]) {
      const answer = await share({ expiryHours });
      // JSON has no Infinity, it arrives as null and means the default.
      expect(answer.status).toBe(expiryHours === "never" ? 400 : 200);
    }
  });

  it("stores only hashes of the link and its password", async () => {
    const { body } = await share({ password: "open sesame" });
    const row = server.sqlite
      .prepare("SELECT * FROM p_session_sharing_shares")
      .get() as Record<string, string>;
    expect(row.link_token).toMatch(/^sha256:/);
    expect(row.password_hash).toMatch(/^scrypt:/);
    expect(JSON.stringify(row)).not.toContain(body.linkToken);
    expect(JSON.stringify(row)).not.toContain("open sesame");
    expect(body.linkToken).toMatch(/^[\w-]{43}$/);
  });

  it("refuses a session that is not the caller's", async () => {
    expect((await share({}, "anna")).status).toBe(403);
    expect((await share({ sessionId: "nope" })).status).toBe(403);
  });

  it("refuses the session under another host's switch", async () => {
    core.hostSharing.set("1", false);
    expect((await share({ hostId: 2 })).status).toBe(403);
    const off = await share();
    expect(off.status).toBe(403);
    expect(off.body.code).toBe("SHARING_OFF");
  });

  it("refuses while an admin has sharing off", async () => {
    await server.ctx.settings.set("globallyEnabled", false);
    expect((await share()).status).toBe(403);
  });

  it("needs the permission, from both sides", async () => {
    core.barred.add("owner");
    expect((await share()).status).toBe(403);
    core.barred.clear();
    core.barred.add("anna");
    const answer = await share({ shareType: "user", targetUserId: "anna" });
    expect(answer.status).toBe(400);
  });

  it.each([
    { protocol: "serial" },
    { hostId: "x" },
    { sessionId: 5 },
    { shareType: "room" },
    { permissionLevel: "admin" },
    { password: "short" },
    { password: 123456 },
    { shareType: "user", targetUserId: "anna", password: "long enough" },
    { shareType: "user", targetUserId: "owner" },
  ])("refuses %o", async (body) => {
    expect((await share(body)).status).toBe(400);
  });
});

describe("opening a link", () => {
  it("says nothing about the server, and gives a pass that works once", async () => {
    const { body } = await share({ permissionLevel: "read-write" });
    const opened = await resolve(body.linkToken);
    expect(Object.keys(opened.body).sort()).toEqual([
      "permissionLevel",
      "protocol",
      "token",
    ]);
    expect(JSON.stringify(opened.body)).not.toMatch(/web-01|owner|s1/);
    const visit = await admitViewer(opened.body.token);
    expect(visit).toMatchObject({
      sessionId: "s1",
      protocol: "ssh",
      readOnly: false,
      viewer: { userId: null, label: "Guest" },
    });
    expect(await admitViewer(opened.body.token)).toBeNull();
    // The link itself opens no socket.
    expect(await admitViewer(body.linkToken)).toBeNull();
  });

  it("carries the pass in a display token for remote desktop", async () => {
    const { body } = await share({ protocol: "rdp" });
    const opened = await resolve(body.linkToken);
    expect(opened.body.token).toMatch(/^display:/);
    expect(core.tokens[0].slice(0, 2)).toEqual(["s1", true]);
    const ticket = opened.body.token.slice("display:".length);
    expect((await admitViewer(ticket))?.readOnly).toBe(true);
  });

  it("answers the same for a wrong, ended or expired link", async () => {
    const wrong = await resolve("x".repeat(43));
    const ended = (await share()).body;
    await as("owner", "DELETE", `/${ended.shareId}`);
    const expired = (await share()).body;
    server.sqlite
      .prepare(
        "UPDATE p_session_sharing_shares SET expires_at = ? WHERE id = ?",
      )
      .run(new Date(Date.now() - 1000).toISOString(), expired.shareId);
    const over = (await share()).body;
    core.live.delete("s1");
    for (const answer of [
      wrong,
      await resolve(ended.linkToken),
      await resolve(expired.linkToken),
      await resolve(over.linkToken),
    ]) {
      expect(answer).toEqual(wrong);
      expect(answer.status).toBe(404);
    }
  });

  it("does not open a share meant for a user", async () => {
    const { body } = await share({ shareType: "user", targetUserId: "anna" });
    expect(body.linkToken).toBeNull();
    for (const id of [body.shareId, "null", "undefined"]) {
      expect((await resolve(id)).status).toBe(404);
    }
  });

  it("asks for the password first and says nothing else", async () => {
    const { body } = await share({ password: "open sesame" });
    expect((await resolve(body.linkToken)).body).toEqual({
      passwordRequired: true,
    });
    expect((await resolve(body.linkToken, "")).body).toEqual({
      passwordRequired: true,
    });
    const wrong = await resolve(body.linkToken, "guess");
    expect(wrong.status).toBe(403);
    expect(wrong.body.token).toBeUndefined();
    expect((await resolve(body.linkToken, "open sesame")).body.token).toEqual(
      expect.any(String),
    );
    expect(actions()).toContain("session_share_wrong_password");
  });

  it("stops password guessing, right one or not", async () => {
    const { body } = await share({ password: "open sesame" });
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) {
      codes.push((await resolve(body.linkToken, `guess ${i}`)).status);
    }
    expect(codes.slice(0, 20)).toEqual(Array(20).fill(403));
    expect(codes[20]).toBe(429);
    expect((await resolve(body.linkToken, "open sesame")).status).toBe(429);
  });

  it("slows down someone trying links", async () => {
    const codes = [];
    for (let i = 0; i < 31; i++) codes.push((await resolve(`x${i}`)).status);
    expect(codes[29]).toBe(404);
    expect(codes[30]).toBe(429);
  });

  it("stops at once when sharing, the host or its owner is off", async () => {
    const { body } = await share();
    const status = async () => (await resolve(body.linkToken)).status;
    expect(await status()).toBe(200);
    core.hostSharing.set("1", false);
    expect(await status()).toBe(404);
    core.hostSharing.clear();
    core.barred.add("owner");
    expect(await status()).toBe(404);
    core.barred.clear();
    await server.ctx.settings.set("globallyEnabled", false);
    expect(await status()).toBe(404);
    await server.ctx.settings.set("globallyEnabled", true);
    server.sqlite.exec("DELETE FROM ssh_data");
    expect(await status()).toBe(404);
  });

  it("hides what went wrong", async () => {
    const { body } = await share();
    server.sqlite.exec("DROP TABLE p_session_sharing_share_participants");
    server.sqlite.exec("DROP TABLE p_session_sharing_shares");
    const answer = await resolve(body.linkToken);
    expect(answer.status).toBe(500);
    expect(answer.body.error).toBe("Failed to open the shared session");
  });
});

describe("sharing with a user", () => {
  it("lets only that user in", async () => {
    const { body } = await share({ shareType: "user", targetUserId: "anna" });
    const mine = await as("anna", "GET", "/shared-with-me");
    expect(mine.body).toEqual([
      {
        shareId: body.shareId,
        protocol: "ssh",
        hostName: "web-01",
        sharedByUsername: "owner",
        permissionLevel: "read-only",
        expiresAt: body.expiresAt,
      },
    ]);
    expect((await as("bob", "GET", "/shared-with-me")).body).toEqual([]);
    const join = `/${body.shareId}/join`;
    expect((await as("bob", "POST", join)).status).toBe(404);
    const joined = await as("anna", "POST", join);
    const visit = await admitViewer(joined.body.token);
    expect(visit?.viewer).toMatchObject({ userId: "anna", label: "anna" });

    core.barred.add("anna");
    expect((await as("anna", "POST", join)).status).toBe(403);
  });

  it("does not take a link share's id", async () => {
    const { body } = await share();
    expect((await as("anna", "POST", `/${body.shareId}/join`)).status).toBe(
      404,
    );
  });

  it("lists who can be picked by name only", async () => {
    core.barred.add("bob");
    expect((await as("owner", "GET", "/directory")).body).toEqual({
      users: [{ id: "anna", username: "anna" }],
    });
  });
});

describe("the owner's shares", () => {
  it("lists them without the token, with how many watch", async () => {
    const { body } = await share({ password: "open sesame" });
    const opened = await resolve(body.linkToken, "open sesame");
    const visit = await admitViewer(opened.body.token);
    visit!.entered(() => {});
    const { shares } = (await as("owner", "GET", "/active")).body;
    expect(shares).toEqual([
      expect.objectContaining({
        id: body.shareId,
        hasPassword: true,
        watching: 1,
        shareType: "link",
      }),
    ]);
    expect(JSON.stringify(shares)).not.toMatch(/sha256|scrypt/);
    visit!.left();
    const host = await as("owner", "GET", "/host/1/active");
    expect(host.body.shares[0].watching).toBe(0);
    expect((await as("owner", "GET", "/host/2/active")).body.shares).toEqual(
      [],
    );
    expect((await as("owner", "GET", "/host/x/active")).status).toBe(400);
    expect((await as("anna", "GET", "/active")).body.shares).toEqual([]);
  });

  it("cuts everyone off when one ends", async () => {
    const { body } = await share();
    const { token } = (await resolve(body.linkToken)).body;
    const spare = (await resolve(body.linkToken)).body.token;
    const close = vi.fn();
    (await admitViewer(token))!.entered(close);

    expect((await as("anna", "DELETE", `/${body.shareId}`)).status).toBe(404);
    expect(close).not.toHaveBeenCalled();
    expect((await as("owner", "DELETE", `/${body.shareId}`)).status).toBe(200);
    expect(close).toHaveBeenCalledOnce();
    // A pass handed out before the end is worth nothing after it.
    expect(await admitViewer(spare)).toBeNull();
    expect((await as("owner", "DELETE", `/${body.shareId}`)).status).toBe(200);
    expect(actions()).toEqual([
      "session_share_created",
      "session_share_joined",
      "session_share_ended",
    ]);
  });

  it("can be ended by an admin who manages sessions", async () => {
    const { body } = await share();
    core.admins.add("bob");
    expect((await as("bob", "DELETE", `/${body.shareId}`)).status).toBe(200);
  });

  it("can end the whole session, but only its owner can", async () => {
    const { body } = await share();
    core.admins.add("bob");
    const end = `/${body.shareId}/end`;
    expect((await as("bob", "POST", end)).status).toBe(404);
    expect(core.ended).toEqual([]);
    expect((await as("owner", "POST", end)).status).toBe(200);
    expect(core.ended).toEqual(["s1"]);
  });

  it("turning sharing off cuts everyone off", async () => {
    const { body } = await share();
    const close = vi.fn();
    const { token } = (await resolve(body.linkToken)).body;
    (await admitViewer(token))!.entered(close);
    await server.ctx.settings.set("globallyEnabled", false);
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("the audit log", () => {
  it("says who shared what, and who joined from where", async () => {
    const { body } = await share({ permissionLevel: "read-write" });
    const { token } = (await resolve(body.linkToken)).body;
    (await admitViewer(token))!.entered(() => {});
    await vi.waitFor(() => expect(core.audits).toHaveLength(2));
    expect(core.audits).toMatchObject([
      {
        action: "session_share_created",
        userId: "owner",
        resourceId: body.shareId,
        resourceName: "root@web-01:22",
      },
      {
        action: "session_share_joined",
        userId: null,
        username: "Guest",
        ipAddress: "10.0.0.1",
      },
    ]);
    expect(JSON.stringify(core.audits)).not.toContain(body.linkToken);
    const row = server.sqlite
      .prepare("SELECT join_count FROM p_session_sharing_shares")
      .get();
    await vi.waitFor(() => expect(row).toBeTruthy());
  });
});

it("tells the page whether sharing is on and where links point", async () => {
  const read = async () => (await as("owner", "GET", "/public-url")).body;
  expect(await read()).toEqual({ enabled: true, url: null });
  await server.ctx.settings.set("publicUrl", "https://share.example.com/t?x=1");
  await server.ctx.settings.set("globallyEnabled", false);
  expect(await read()).toEqual({
    enabled: false,
    url: "https://share.example.com/t",
  });
  await server.ctx.settings.set("publicUrl", "javascript:alert(1)");
  expect((await read()).url).toBeNull();
});
