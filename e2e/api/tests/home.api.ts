import {
  admin,
  anonymous,
  base,
  other,
  unique,
  user,
} from "./helpers/client.ts";
import { openTerminal, sshHost } from "./helpers/hosts.ts";

describe("home", () => {
  it("says how long the server is up", async () => {
    expect(await user().get("/dashboard/uptime")).toMatchObject({
      uptimeMs: expect.any(Number),
      uptimeSeconds: expect.any(Number),
      formatted: expect.any(String),
    });
  });

  it("logs, lists and clears activity", async () => {
    const host = await sshHost();
    await user().post("/dashboard/activity/log", {
      type: "terminal",
      hostId: host.id,
      hostName: host.name,
    });
    const recent = () => user().get("/dashboard/activity/recent", { limit: 5 });
    expect(await recent()).toContainEqual(
      expect.objectContaining({
        id: expect.any(Number),
        type: "terminal",
        hostId: host.id,
        hostName: host.name,
        timestamp: expect.any(String),
      }),
    );
    await user().delete("/dashboard/activity/reset");
    expect(await recent()).toEqual([]);
    await user().want(400, "POST", "/dashboard/activity/log", { body: {} });
  });
});

describe("open tabs", () => {
  it("adds, changes and closes one", async () => {
    const host = await sshHost();
    const id = unique("tab");
    const find = async () =>
      (await user().get("/open-tabs")).find((tab) => tab.id === id);
    await user().post("/open-tabs", {
      id,
      tabType: "terminal",
      hostId: host.id,
      label: host.name,
      tabOrder: 0,
      backendSessionId: null,
    });
    expect(await find()).toMatchObject({
      tabType: "terminal",
      hostId: host.id,
      label: host.name,
      tabOrder: 0,
      backendSessionId: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    await user().patch(`/open-tabs/${id}`, { label: "renamed", tabOrder: 2 });
    expect(await find()).toMatchObject({ label: "renamed", tabOrder: 2 });
    expect(
      (await other().get("/open-tabs")).find((tab) => tab.id === id),
    ).toBeUndefined();
    await user().delete(`/open-tabs/${id}`);
    expect(await find()).toBeUndefined();
    await user().want(400, "POST", "/open-tabs", { body: {} });
  });
});

describe("session sharing", () => {
  const SHARING = "/plugin-api/session-sharing";

  it("makes a link to a terminal, and takes it back", async () => {
    const host = await sshHost();
    const terminal = await openTerminal(user(), host);
    const { sessionId } = await terminal.next("sessionCreated");
    const body = {
      hostId: host.id,
      sessionId,
      tabInstanceId: "e2e",
      protocol: "ssh",
      shareType: "link",
      permissionLevel: "read-only",
      expiryHours: 1,
    };
    const made = await user().call("POST", `${SHARING}/create`, { body });
    expect([200, 201]).toContain(made.status);
    expect(made.json).toMatchObject({
      shareId: expect.any(String),
      linkToken: expect.any(String),
      expiresAt: expect.any(String),
    });
    const path = `${SHARING}/resolve/${made.json.linkToken}`;
    expect((await anonymous().call("GET", path)).status).toBe(200);
    expect(await user().get(`${SHARING}/public-url`)).toHaveProperty("url");
    const theirs = await other().call("POST", `${SHARING}/create`, { body });
    expect([403, 404]).toContain(theirs.status);
    await other().want(404, "DELETE", `${SHARING}/${made.json.shareId}`);
    await user().delete(`${SHARING}/${made.json.shareId}`);
    expect((await anonymous().call("GET", path)).status).toBeGreaterThan(400);
    await user().want(400, "POST", `${SHARING}/create`, { body: {} });
    terminal.send({ type: "disconnect" });
    await terminal.close();
  });
});

describe("alerts", () => {
  const ALERTS = "/plugin-api/alerts";

  it("lists, counts and marks alerts read", async () => {
    expect(await user().get(`${ALERTS}/items`, { limit: 50 })).toEqual({
      items: expect.any(Array),
      unread: expect.any(Number),
    });
    await user().get(`${ALERTS}/items`, { unread: true, limit: 5 });
    await user().post(`${ALERTS}/items/read`, { all: true });
    expect(await user().get(`${ALERTS}/unread`)).toMatchObject({ count: 0 });
    expect(await user().post(`${ALERTS}/items/read`)).toEqual({ count: 0 });
    await user().want(404, "DELETE", `${ALERTS}/items/999999`);
    await user().delete(`${ALERTS}/items?read=true`);
    await user().delete(`${ALERTS}/items`);
    expect((await user().get(`${ALERTS}/items`)).items).toEqual([]);
  });

  it("registers a phone for push and removes it", async () => {
    const install = unique("phone");
    const device = {
      token: "ExponentPushToken[e2e-not-a-real-one]",
      platform: "android",
      name: "E2E phone",
      accountKey: "e2e",
      enabled: false,
      minSeverity: "warning",
    };
    expect(
      await user().put(`${ALERTS}/devices/${install}`, device),
    ).toMatchObject({
      name: "E2E phone",
      enabled: false,
      minSeverity: "warning",
    });
    const devices = await user().get(`${ALERTS}/devices`);
    expect(devices.length).toBe(1);
    expect(JSON.stringify(devices)).not.toContain(device.token);
    expect(await other().get(`${ALERTS}/devices`)).toEqual([]);
    await user().want(400, "PUT", `${ALERTS}/devices/${install}`, { body: {} });
    await user().delete(`${ALERTS}/devices/${install}`);
    expect(await user().get(`${ALERTS}/devices`)).toEqual([]);
  });
});

describe("the server and its features", () => {
  it("says its version and health", async () => {
    expect(await user().get("/version")).toMatchObject({
      localVersion: expect.stringMatching(/^\d+\.\d+\.\d+/),
    });
    expect(await admin().get("/users/db-health")).toMatchObject({
      status: "ok",
    });
    const feed = await user().call("GET", "/releases/rss", {
      query: { per_page: 5 },
    });
    // GitHub answers, or this machine cannot reach it.
    expect([200, 500, 502, 503]).toContain(feed.status);
  });

  it("lists the features the apps look for", async () => {
    const list = await user().get("/plugins");
    const plugins = Array.isArray(list) ? list : list.plugins;
    for (const id of [
      "ssh-terminal",
      "file-manager",
      "docker",
      "tunnels",
      "host-metrics",
      "snippets",
      "remote-desktop",
      "alerts",
      "totp",
      "wake-on-lan",
      "session-sharing",
      "sync",
    ])
      expect(plugins).toContainEqual(expect.objectContaining({ id }));
    await anonymous().want(200, "GET", "/plugins/public-manifest");
  });

  it("saves a person's settings for a feature", async () => {
    const path = "/plugins/file-manager/settings/user";
    const { values } = await user().get(path);
    expect(values).toEqual(expect.any(Object));
    await user().put(path, { transferConcurrency: 3 });
    expect((await user().get(path)).values.transferConcurrency).toBe(3);
    expect((await other().get(path)).values.transferConcurrency).not.toBe(3);
    await user().want(400, "PUT", path, {
      body: { transferConcurrency: "big" },
    });
    await user().want(403, "GET", "/plugins/docker/settings/admin");
    expect(
      (await admin().get("/plugins/docker/settings/admin")).values,
    ).toEqual(expect.any(Object));
  });

  it("answers for Vault and Tailscale when nobody set them up", async () => {
    expect(
      (await user().call("GET", "/plugin-api/vault/profiles")).status,
    ).toBe(200);
    // The app's device list, read from the caller's tailnet host sources.
    expect(await user().get("/plugin-api/tailscale/devices")).toEqual({
      devices: [],
      hasApiKey: false,
    });
    expect((await fetch(`${base()}/plugin-api/tailscale/devices`)).status).toBe(
      401,
    );
  });
});
