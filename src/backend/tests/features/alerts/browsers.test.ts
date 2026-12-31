import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionsEnded } from "../../../auth/session-ended.js";
import { addChannel, startServer, WEBHOOK, type TestServer } from "./helpers";

const session = vi.hoisted(() => ({ id: "session-1" }));
vi.mock("../../../plugins/actor.js", async (actual) => ({
  ...(await actual<typeof import("../../../plugins/actor.js")>()),
  getActorSessionId: () => session.id,
}));

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  session.id = "session-1";
});

/** What a browser hands over, plus the key only it holds. */
function browser(name = "abc") {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  const auth = randomBytes(16);
  const endpoint = `https://push.example.com/send/${name}`;
  return {
    pair,
    auth,
    endpoint,
    body: {
      endpoint,
      keys: {
        p256dh: pair.getPublicKey("base64url"),
        auth: auth.toString("base64url"),
      },
      name: "Firefox",
    },
  };
}

/** Opens a push the way the browser does. */
function open(device: ReturnType<typeof browser>, sealed: Buffer) {
  const salt = sealed.subarray(0, 16);
  const sender = sealed.subarray(21, 21 + sealed[20]);
  const data = sealed.subarray(21 + sealed[20]);
  const derive = (
    secret: Buffer,
    with_: Buffer,
    info: Buffer | string,
    length: number,
  ) => Buffer.from(hkdfSync("sha256", secret, with_, info, length));
  const ikm = derive(
    device.pair.computeSecret(sender),
    device.auth,
    Buffer.concat([
      Buffer.from("WebPush: info\0"),
      device.pair.getPublicKey(),
      sender,
    ]),
    32,
  );
  const decipher = createDecipheriv(
    "aes-128-gcm",
    derive(ikm, salt, "Content-Encoding: aes128gcm\0", 16),
    derive(ikm, salt, "Content-Encoding: nonce\0", 12),
  );
  decipher.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([
    decipher.update(data.subarray(0, data.length - 16)),
    decipher.final(),
  ]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString());
}

const accepted = () => new Response(null, { status: 201 });

const alert = (recipient = "alice") => ({
  source: "docker",
  recipients: [recipient],
  notification: {
    title: "Container down",
    body: "web stopped",
    severity: "critical" as const,
    category: "docker.down",
  },
});

const put = (
  device: ReturnType<typeof browser>,
  extra: Record<string, unknown> = {},
  options: { install?: string; user?: string } = {},
) =>
  server!.request("PUT", `/browsers/${options.install ?? "install-0001"}`, {
    body: { ...device.body, ...extra },
    user: options.user,
  });

const browsers = async (user?: string) =>
  (await server!.request("GET", "/browsers", { user })).body;
const rules = async (user?: string) =>
  (await server!.request("GET", "/rules", { user })).body;

describe("browsers", () => {
  it("gives out one public key", async () => {
    server = await startServer();
    const first = await server.request("GET", "/browsers/key");
    expect(Buffer.from(first.body.key, "base64url")).toHaveLength(65);
    expect((await server.request("GET", "/browsers/key")).body).toEqual(
      first.body,
    );
  });

  it("adds a channel and a rule, keeps choices and hides the address", async () => {
    server = await startServer();
    const device = browser();
    const made = await put(device, { minSeverity: "critical" });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({
      installId: "install-0001",
      name: "Firefox",
      minSeverity: "critical",
      hideContent: false,
      enabled: true,
    });
    const hidden = await put(device, { hideContent: true });
    expect(hidden.body).toMatchObject({
      channelId: made.body.channelId,
      minSeverity: "critical",
      hideContent: true,
    });
    // A refresh sends no choices and keeps them.
    expect((await put(device)).body).toMatchObject({ hideContent: true });
    expect(await rules()).toEqual([
      expect.objectContaining({
        name: "Browser: Firefox",
        channelIds: [made.body.channelId],
      }),
    ]);
    const listed = JSON.stringify(await browsers());
    const channel = await server.request(
      "GET",
      `/channels/${made.body.channelId}`,
    );
    for (const secret of [
      device.endpoint,
      device.body.keys.auth,
      device.body.keys.p256dh,
      "session-1",
    ]) {
      expect(listed).not.toContain(secret);
      expect(JSON.stringify(channel.body)).not.toContain(secret);
    }
    const stored = server.db.sqlite
      .prepare("SELECT config FROM p_alerts_channels")
      .get() as { config: string };
    expect(stored.config).not.toContain("push.example.com");
  });

  it("refuses addresses that are not a push service and bad keys", async () => {
    server = await startServer();
    const device = browser();
    for (const endpoint of [
      "",
      "not a url",
      "http://push.example.com/x",
      "https://user:pw@push.example.com/x",
      "https://localhost/x",
      "https://api.localhost./x",
      "https://127.0.0.1/x",
      "https://10.1.2.3/x",
      "https://192.168.1.1/x",
      "https://[::1]/x",
      "https://169.254.169.254/latest/meta-data",
      `https://push.example.com/${"x".repeat(2100)}`,
    ]) {
      expect((await put(device, { endpoint })).status, endpoint).toBe(400);
    }
    for (const keys of [
      {},
      { p256dh: "abc", auth: device.body.keys.auth },
      { p256dh: device.body.keys.p256dh, auth: "abc" },
    ]) {
      expect((await put(device, { keys })).status).toBe(400);
    }
    expect((await put(device, {}, { install: "no" })).status).toBe(400);
    expect(await browsers()).toEqual([]);
  });

  it("cannot be made or repointed through the channel routes", async () => {
    server = await startServer();
    const device = browser();
    const config = { ...device.body.keys, endpoint: device.endpoint };
    const typed = await server.request("POST", "/channels", {
      body: { name: "x", type: "webpush", config },
    });
    expect(typed.status).toBe(400);

    const made = (await put(device)).body;
    const webhook = await addChannel(server, WEBHOOK);
    for (const [id, type] of [
      [made.channelId, "webhook"],
      [webhook, "webpush"],
    ]) {
      const changed = await server.request("PUT", `/channels/${id}`, {
        body: { type, config: WEBHOOK.config },
      });
      expect(changed.status).toBe(400);
    }
    const renamed = await server.request("PUT", `/channels/${made.channelId}`, {
      body: {
        name: "Laptop",
        config: { endpoint: "https://elsewhere.example/x" },
      },
    });
    expect(renamed.status).toBe(200);
    server.fetches.length = 0;
    await server.hub.deliver(alert());
    expect(server.fetches.map((call) => call.url)).toContain(device.endpoint);

    await server.request("DELETE", `/channels/${made.channelId}`);
    expect(await rules()).toEqual([]);
  });

  it("keeps another user's browser out of reach", async () => {
    server = await startServer();
    const device = browser();
    await put(device);

    const stolen = browser();
    const claim = await put(
      device,
      { keys: stolen.body.keys },
      { user: "bob", install: "install-bob1" },
    );
    expect(claim.status).toBe(409);
    await server.request("DELETE", "/browsers/install-0001", { user: "bob" });
    const bobs = await put(stolen, {}, { user: "bob" });
    expect(bobs.status).toBe(409);
    expect(await browsers("bob")).toEqual([]);
    expect(await browsers()).toHaveLength(1);
  });

  it("moves a browser to whoever signed in on it last", async () => {
    server = await startServer();
    const device = browser();
    await put(device);
    session.id = "session-2";
    expect((await put(device, {}, { user: "bob" })).status).toBe(200);
    expect(await browsers()).toEqual([]);
    expect(await rules()).toEqual([]);
    expect(await browsers("bob")).toHaveLength(1);
  });

  it("turns off, and doing it twice is fine", async () => {
    server = await startServer();
    await put(browser());
    for (let i = 0; i < 2; i += 1) {
      const gone = await server.request("DELETE", "/browsers/install-0001");
      expect(gone.status).toBe(200);
    }
    expect(await browsers()).toEqual([]);
    expect(await rules()).toEqual([]);
  });

  it("keeps at most twenty browsers", async () => {
    server = await startServer();
    for (let i = 0; i < 21; i += 1) {
      await put(browser(`n${i}`), {}, { install: `install-${1000 + i}` });
    }
    const list = await browsers();
    expect(list).toHaveLength(20);
    expect(list[0].installId).toBe("install-1001");
  });
});

describe("pushing to a browser", () => {
  it("sends it sealed, with no read link", async () => {
    server = await startServer({ respond: accepted });
    const device = browser();
    await put(device);
    const result = await server.hub.deliver(alert());
    expect(result.failures).toEqual([]);

    const call = server.fetches.find((c) => c.url === device.endpoint)!;
    expect(call.init?.method).toBe("POST");
    expect(call.init?.headers).toMatchObject({
      "Content-Encoding": "aes128gcm",
      Urgency: "high",
      TTL: "86400",
    });
    expect(call.init?.headers?.Authorization).toMatch(/^vapid t=.+, k=.+$/);
    expect(call.init?.allowPrivateHosts).toBeUndefined();
    const sealed = call.init?.body as unknown as Buffer;
    expect(sealed.includes("Container down")).toBe(false);
    expect(sealed.includes("web stopped")).toBe(false);
    const items = (await server.request("GET", "/items")).body.items;
    expect(open(device, sealed)).toEqual({
      id: items[0].id,
      severity: "critical",
      title: "Container down",
      body: "web stopped",
    });
  });

  it("can say only that there is a new alert", async () => {
    server = await startServer({ respond: accepted });
    const device = browser();
    await put(device, { hideContent: true });
    await server.hub.deliver(alert());
    const call = server.fetches.find((c) => c.url === device.endpoint)!;
    const payload = open(device, call.init?.body as unknown as Buffer);
    expect(payload).toEqual({
      id: expect.any(Number),
      severity: "critical",
      hidden: true,
    });
  });

  it.each([404, 410])(
    "forgets a browser the push service answers %i for",
    async (status) => {
      server = await startServer({
        respond: () => new Response(null, { status }),
      });
      await put(browser());
      const result = await server.hub.deliver(alert());
      expect(result.failures).toHaveLength(1);
      expect(await browsers()).toEqual([]);
      expect(await rules()).toEqual([]);
    },
  );

  it("keeps it through other errors", async () => {
    server = await startServer({
      respond: () => new Response("busy", { status: 503 }),
    });
    await put(browser());
    const result = await server.hub.deliver(alert());
    expect(result.failures[0].error).toMatch(/HTTP 503/);
    expect(await browsers()).toHaveLength(1);
  });

  it("stops for someone who lost the permission", async () => {
    server = await startServer();
    await put(browser());
    const { db } = server;
    await server.close({ keepDb: true });
    server = await startServer({ db, permissions: [] });
    await server.hub.deliver(alert());
    expect(server.fetches).toEqual([]);
    const left = db.sqlite
      .prepare("SELECT COUNT(*) AS n FROM p_alerts_channels")
      .get() as { n: number };
    expect(left.n).toBe(0);
  });
});

describe("signing out", () => {
  async function two() {
    server = await startServer();
    await put(browser("one"), {}, { install: "install-0001" });
    session.id = "session-2";
    await put(browser("two"), {}, { install: "install-0002" });
    session.id = "session-3";
    await put(browser("bob"), {}, { user: "bob" });
  }
  const left = async (user?: string) =>
    (await browsers(user)).map(
      (entry: { installId: string }) => entry.installId,
    );

  it("removes the browser of the session that ended", async () => {
    await two();
    sessionsEnded({ userId: "alice", sessionId: "session-1" });
    await vi.waitFor(async () =>
      expect(await left()).toEqual(["install-0002"]),
    );
    await vi.waitFor(async () => expect(await rules()).toHaveLength(1));
    expect(await left("bob")).toHaveLength(1);
  });

  it("keeps only the session that stays", async () => {
    await two();
    sessionsEnded({ userId: "alice", except: "session-2" });
    await vi.waitFor(async () =>
      expect(await left()).toEqual(["install-0002"]),
    );
    expect(await left("bob")).toHaveLength(1);
  });

  it("removes everyone's when all sessions end", async () => {
    await two();
    sessionsEnded({});
    await vi.waitFor(async () => {
      expect(await left()).toEqual([]);
      expect(await left("bob")).toEqual([]);
    });
  });
});
