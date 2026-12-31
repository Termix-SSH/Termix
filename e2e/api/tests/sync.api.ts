import {
  Client,
  anonymous,
  base,
  other,
  signIn,
  unique,
} from "./helpers/client.ts";
import { user, userInfo } from "./helpers/client.ts";
import { phoneHost } from "./helpers/hosts.ts";

const SYNC = "/sync/v2";

/** Links a device the way each app does: it trades its own fresh login. */
async function link(clientType: "mobile" | "desktop") {
  const login = await signIn(userInfo().username, userInfo().password);
  const answer = await login.post(`${SYNC}/link`, {
    deviceName: `E2E ${clientType}`,
    deviceId: unique("device"),
    clientType,
  });
  expect(answer).toEqual({
    token: expect.any(String),
    user: { id: userInfo().id, username: userInfo().username },
    server: { version: expect.any(String) },
  });
  await login.want(401, "GET", "/users/me");
  const client = new Client(answer.token);
  return clientType === "desktop" ? client.desktop() : client;
}

/** Every change from a cursor on, and where it ends. */
async function pull(device: Client, from = 0) {
  const changes: any[] = [];
  for (let cursor = from; ;) {
    const page = await device.get(`${SYNC}/changes`, { cursor, limit: 100 });
    expect(page).toEqual({
      changes: expect.any(Array),
      nextCursor: expect.any(Number),
      hasMore: expect.any(Boolean),
      entityTypes: expect.arrayContaining([
        expect.objectContaining({ type: "hosts", order: expect.any(Number) }),
      ]),
      unread: [],
      restoredTo: null,
    });
    changes.push(...page.changes);
    cursor = page.nextCursor;
    if (!page.hasMore) return { changes, cursor };
  }
}

describe("sync", () => {
  it("introduces itself to both apps", async () => {
    for (const clientType of ["mobile", "desktop"])
      expect(
        await anonymous().get(`${SYNC}/info`, { clientType }),
      ).toMatchObject({
        termix: true,
        protocol: 1,
        name: expect.any(String),
        version: expect.any(String),
      });
  });

  it("asks for a login", async () => {
    await anonymous().want(401, "POST", `${SYNC}/link`, { body: {} });
    await anonymous().want(401, "GET", `${SYNC}/changes`);
    await anonymous().want(401, "GET", `${SYNC}/events`);
  });

  it.each(["mobile", "desktop"] as const)(
    "sends a %s device changes, takes its own, and unlinks",
    async (clientType) => {
      const device = await link(clientType);
      const start = await pull(device);
      const name = unique("synced");
      const made = await user().post("/host/db/host", phoneHost({ name }));
      const news = await pull(device, start.cursor);
      const change = news.changes.find(
        (entry) => entry.entityType === "hosts" && entry.row?.name === name,
      );
      expect(change).toMatchObject({
        seq: expect.any(Number),
        syncId: expect.any(String),
        revision: expect.any(Number),
        deleted: false,
        row: { username: phoneHost().username, password: phoneHost().password },
      });
      const { syncId, row } = change;
      expect(await device.get(`${SYNC}/hosts/${syncId}`)).toMatchObject({
        id: made.id,
      });

      const push = async (op: object) =>
        (
          await device.post(`${SYNC}/push`, {
            ops: [{ entityType: "hosts", syncId, ...op }],
          })
        ).results[0];
      const saved = await push({
        op: "upsert",
        baseRevision: change.revision,
        row: { ...row, notes: "from the device" },
      });
      expect(saved).toEqual({
        entityType: "hosts",
        syncId,
        status: "ok",
        revision: expect.any(Number),
      });
      const read = await user().get(`/host/db/host/${made.id}`);
      expect(read).toMatchObject({ name, notes: "from the device" });

      // The device missed a change, so it gets the server's copy back.
      expect(
        await push({
          op: "upsert",
          baseRevision: change.revision,
          row: { ...row, notes: "too late" },
        }),
      ).toMatchObject({
        status: "conflict",
        revision: saved.revision,
        deleted: false,
        row: { notes: "from the device" },
      });
      expect(
        await push({ op: "delete", baseRevision: saved.revision }),
      ).toMatchObject({ status: "ok" });
      await user().want(404, "GET", `/host/db/host/${made.id}`);
      await device.want(404, "GET", `${SYNC}/hosts/${syncId}`);

      // A host the device made itself.
      const own = crypto.randomUUID();
      expect(
        await push({
          syncId: own,
          op: "upsert",
          baseRevision: 0,
          row: { ...row, name: `${name}-2` },
        }),
      ).toMatchObject({ syncId: own, status: "ok" });
      const { id } = await device.get(`${SYNC}/hosts/${own}`);
      expect((await user().get(`/host/db/host/${id}`)).name).toBe(`${name}-2`);
      await user().delete(`/host/db/host/${id}`);
      expect((await pull(device, news.cursor)).changes).toContainEqual(
        expect.objectContaining({ syncId: own, deleted: true }),
      );

      await device.post(`${SYNC}/unlink`);
      await device.want(401, "GET", `${SYNC}/changes`);
    },
  );

  it("answers host status, ids, devices and trash for a device", async () => {
    const device = await link("desktop");
    const { changes } = await pull(device);
    const host = changes.find(
      (entry) => entry.entityType === "hosts" && !entry.deleted,
    );
    expect(await device.get(`${SYNC}/host-status`)).toEqual(expect.any(Object));
    if (host)
      expect(
        await device.post(`${SYNC}/ids`, { hosts: [host.syncId, "nope"] }),
      ).toEqual({ hosts: { [host.syncId]: expect.any(Number) } });
    await device.want(400, "POST", `${SYNC}/ids`, { body: { hosts: "x" } });
    expect(await device.post(`${SYNC}/trash`, { purge: [] })).toEqual({
      days: expect.any(Number),
      purged: expect.any(Array),
    });
    expect(JSON.stringify(await device.get(`${SYNC}/devices`))).toContain(
      "E2E desktop",
    );
    expect(JSON.stringify(await device.get(`${SYNC}/plugins`))).toContain(
      "ssh-terminal",
    );
    const refreshed = await device.post(`${SYNC}/session/refresh`);
    expect(refreshed).toHaveProperty("token");
    if (refreshed.token) device.token = refreshed.token;
    await device.post(`${SYNC}/unlink`);
    await device.want(401, "GET", "/users/me");
  });

  it("keeps one person's changes from another and refuses bad input", async () => {
    const { changes } = await pull(other());
    expect(
      changes.filter((entry) => entry.entityType === "hosts" && entry.row),
    ).toEqual([]);
    await user().want(400, "POST", `${SYNC}/push`, { body: { ops: "x" } });
    await user().want(400, "GET", `${SYNC}/changes`, {
      query: { cursor: "abc" },
    });
  });
});

describe("event streams", () => {
  /** Reads a stream until `find` is happy, then hangs up. */
  async function stream(
    path: string,
    token: string,
    act: () => Promise<unknown>,
    find: RegExp,
  ) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 20_000);
    const response = await fetch(base() + path, {
      headers: {
        accept: "text/event-stream",
        authorization: `Bearer ${token}`,
      },
      signal: stop.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    let text = "";
    let acted = false;
    try {
      for await (const chunk of response.body!) {
        text += Buffer.from(chunk).toString();
        if (!acted) {
          acted = true;
          void act();
        }
        if (find.test(text)) return text;
      }
    } catch {
      // Falls through to the message below.
    } finally {
      clearTimeout(timer);
      stop.abort();
    }
    throw new Error(`${path} never sent ${find}: ${text.slice(0, 400)}`);
  }

  it("tells a linked device about a change", async () => {
    const device = await link("mobile");
    let id = 0;
    await stream(
      `${SYNC}/events`,
      device.token!,
      async () => {
        const name = unique("event");
        id = (await user().post("/host/db/host", phoneHost({ name }))).id;
      },
      /^event: change/m,
    );
    await user().delete(`/host/db/host/${id}`);
    await device.post(`${SYNC}/unlink`);
  });

  it("keeps the alert stream open", async () => {
    await stream(
      "/plugin-api/alerts/stream",
      user().token!,
      async () => {},
      /^(:|data:|event:|retry:)/m,
    );
  });
});
