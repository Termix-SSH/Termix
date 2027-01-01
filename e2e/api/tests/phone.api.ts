// Calls only released phone and desktop apps make, with the fields they read.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { inject } from "vitest";
import { admin, anonymous, other, unique, user } from "./helpers/client.ts";
import { sshHost } from "./helpers/hosts.ts";

const text = expect.any(String);
const number = expect.any(Number);
const flag = expect.any(Boolean);

describe("plugin list", () => {
  it("names the screens the phone app gates on a plugin", async () => {
    const plugins = await user().get("/plugins");
    for (const id of ["operations-center", "credential-tools", "tailscale"])
      expect(plugins).toContainEqual(
        expect.objectContaining({ id, enabled: true, state: "active" }),
      );
    const desktop = await user().desktop().get("/plugins");
    expect(desktop.map((entry) => entry.id)).not.toContain("credential-tools");
  });

  it("serves the files of a built in page", async () => {
    for (const id of ["homepage", "alerts"]) {
      const en = await user().get(`/plugin-assets/${id}/locales/en.json`);
      expect(Object.keys(en).length).toBeGreaterThan(0);
    }
    await user().want(404, "GET", "/plugin-assets/homepage/nothing.js");
  });

  it("tells the desktop what the registry offers", async () => {
    const answer = await admin().desktop().get("/plugins/registry");
    expect(answer).toMatchObject({
      registry: { id: text, url: text },
      registries: expect.any(Array),
      plugins: expect.any(Array),
    });
    await user().desktop().want(404, "GET", "/sync/v2/plugins/nothing/package");
  });
});

describe("actions", () => {
  it("lists what the phone can run", async () => {
    const catalog = await user().get("/operations/catalog", {
      surface: "mobile",
    });
    expect(catalog.actions).toContainEqual(
      expect.objectContaining({
        id: "alerts.unread",
        pluginId: "alerts",
        pluginName: text,
        title: text,
        scope: "server",
        risk: "read",
        inputs: [],
        available: true,
      }),
    );
    for (const resource of catalog.resources)
      expect(resource).toMatchObject({
        id: text,
        title: text,
        list: text,
        key: text,
      });
    expect(await user().get("/operations/approvals")).toEqual({
      approvals: [],
    });
  });

  it("reads one kind of thing across hosts", async () => {
    const host = await sshHost();
    const { resources } = await user().get("/operations/catalog", {
      surface: "mobile",
    });
    expect(resources.length).toBeGreaterThan(0);
    const read = await user().get(`/operations/resources/${resources[0].id}`, {
      hostIds: String(host.id),
    });
    expect(read).toMatchObject({
      rows: expect.any(Array),
      hosts: [expect.objectContaining({ state: text })],
    });
  });

  it("runs one and keeps the run", async () => {
    const run = await user().post("/operations/alerts.unread/run", {});
    expect(run).toMatchObject({ status: "success" });
    const host = await sshHost();
    const change = await user().post(
      "/operations/file-manager.make-folder/run",
      { hostId: host.id, input: { path: "/tmp/e2e-never" }, dryRun: true },
    );
    expect(change).toMatchObject({ runId: text, status: text });
    const { runs } = await user().get("/operations/runs", { limit: 50 });
    expect(runs).toContainEqual(
      expect.objectContaining({
        id: change.runId,
        actionId: "file-manager.make-folder",
        hostName: host.name,
        username: text,
        status: text,
        dryRun: true,
        createdAt: text,
        input: expect.anything(),
        origin: expect.anything(),
        undoAvailable: false,
      }),
    );
    expect(
      await user().post(`/operations/runs/${change.runId}/cancel`),
    ).toEqual({ cancelled: false });
    await user().want(404, "POST", `/operations/runs/${change.runId}/undo`, {
      body: { confirmed: true },
    });
    await other().want(404, "POST", `/operations/runs/${change.runId}/cancel`);
    await user().want(404, "POST", "/operations/approvals/nothing", {
      body: { approve: true },
    });
  });
});

describe("homepage page", () => {
  const HOMEPAGE = "/plugin-api/homepage";
  // Only a server on this machine can reach a server the test starts.
  const local = inject("pid") !== null;

  it("keeps widgets, their places and service links", async () => {
    const item = (
      await user().want(201, "POST", `${HOMEPAGE}/items`, {
        body: { typeId: "clock", title: "Clock", config: { seconds: true } },
      })
    ).json;
    expect(await user().get(`${HOMEPAGE}/items`)).toContainEqual(
      expect.objectContaining({
        id: item.id,
        typeId: "clock",
        title: "Clock",
        config: expect.anything(),
      }),
    );
    const layout = { entries: [{ itemId: item.id, x: 0, y: 1 }] };
    await user().put(`${HOMEPAGE}/layout`, layout);
    expect(await user().get(`${HOMEPAGE}/layout`)).toMatchObject({ layout });
    expect(await user().get(`${HOMEPAGE}/service-links`)).toEqual(
      expect.any(Array),
    );
    await user().delete(`${HOMEPAGE}/items/${item.id}`);
  });

  it("refuses to fetch a private address nobody allowed", async () => {
    const refused = await user().want(400, "GET", `${HOMEPAGE}/proxy`, {
      query: { url: "http://10.255.255.1/", ttl: 1 },
    });
    expect(refused.json).toMatchObject({ error: text, code: text });
  });

  it.runIf(local)("reads a feed, an answer and a ping", async () => {
    const feed = `<rss version="2.0"><channel><item><title>One</title>
      <link>http://example.test/1</link><description>First</description>
      <pubDate>Thu, 01 Oct 2026 00:00:00 GMT</pubDate></item></channel></rss>`;
    const site = http.createServer((request, response) => {
      const json = request.url === "/json";
      response.setHeader(
        "content-type",
        json ? "application/json" : "application/rss+xml",
      );
      response.end(json ? '{"up":true}' : feed);
    });
    await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
    const at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    const SETTINGS = "/plugins/homepage/settings/admin";
    await admin().put(SETTINGS, { privateEndpoints: "127.0.0.1" });
    try {
      const url = `${at}/${unique("feed")}`;
      expect(await user().get(`${HOMEPAGE}/rss`, { url })).toEqual([
        { title: "One", link: text, pubDate: text, description: "First" },
      ]);
      expect(
        await user().get(`${HOMEPAGE}/proxy`, { url: `${at}/json`, ttl: 1 }),
      ).toEqual({ up: true });
      expect(await user().get(`${HOMEPAGE}/ping`, { url })).toMatchObject({
        ok: true,
        statusCode: 200,
        latencyMs: number,
      });
    } finally {
      await admin().put(SETTINGS, { privateEndpoints: "" });
      site.close();
    }
  });
});

describe("sign in and account", () => {
  it("says what a new password needs and counts the users", async () => {
    expect(await anonymous().get("/users/password-rules")).toEqual({
      minLength: number,
      checkBreached: flag,
    });
    expect(await admin().get("/users/count")).toEqual({ count: number });
    await anonymous().want(401, "GET", "/users/count");
  });

  it("answers a sign in method nobody set up", async () => {
    for (const path of ["/users/oidc/authorize", "/users/auth/oidc/start"]) {
      const answer = await anonymous().call("GET", path);
      // The server under test may have one set up.
      if (answer.status === 404) expect(answer.json).toEqual({ error: text });
      else expect([200, 302]).toContain(answer.status);
    }
  });

  it("refuses to link accounts that do not exist", async () => {
    await admin().want(404, "POST", "/users/link-external-to-password", {
      body: { externalUserId: "nobody", targetUsername: "nobody" },
    });
    await admin().want(400, "POST", "/users/unlink-external-from-password", {
      body: { userId: inject("user").id },
    });
  });

  it("unlocks the data with the password", async () => {
    expect(
      await user().post("/users/unlock-data", {
        password: inject("user").password,
      }),
    ).toEqual({ success: true, message: text });
  });

  it("makes a key pair the way the phone asks for one", async () => {
    expect(
      await user().post("/credentials/keys/generate", {
        type: "ssh-rsa",
        bits: 2048,
        passphrase: "",
        comment: "phone",
      }),
    ).toMatchObject({ privateKey: text, publicKey: text, keyType: text });
    for (const old of ["generate-key-pair", "generate-public-key"]) {
      const answer = await user().call("POST", `/credentials/${old}`, {
        body: {},
      });
      expect([200, 400]).toContain(answer.status);
    }
  });
});

describe("remote files", () => {
  const FILES = "/plugin-api/file-manager";

  it.each(["ftp", "smb", "webdav"])(
    "refuses a %s connection to nothing",
    async (kind) => {
      const answer = await user().call("POST", `${FILES}/${kind}/connect`, {
        body: { sessionId: unique("files"), hostId: 2_000_000 },
      });
      expect([403, 404, 502]).toContain(answer.status);
    },
  );
});
