import fs from "node:fs";
import path from "node:path";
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

const { manifest } =
  await import("../../../features/session-recording/manifest.js");
const { migrations } =
  await import("../../../features/session-recording/migrations.js");
const feature = await import("../../../features/session-recording/index.js");
const { createRecorder, startRecording } =
  await import("../../../features/session-recording/recorder.js");
const { parseRange } =
  await import("../../../features/session-recording/routes.js");
const { createRepository } =
  await import("../../../features/session-recording/repository.js");
const { validateSettingsSave } = await import("../../../plugins/settings.js");
const { pluginEvents, TOPICS } = await import("../../../plugins/events.js");

let server: FeatureServer;

beforeEach(async () => {
  core.setUp();
  server = await startFeature({
    manifest,
    migrations,
    load: async () => feature,
    permissions: ["view"],
    before: (sqlite) => {
      sqlite.exec("ALTER TABLE ssh_data ADD COLUMN ip TEXT");
      sqlite.exec(
        "INSERT INTO ssh_data (id, name, ip) VALUES (1, 'web-1', '10.0.0.1'), (2, NULL, '10.0.0.2')",
      );
    },
  });
});
afterEach(async () => {
  await server.close();
  core.tearDown();
});

const CAST =
  '{"version":2,"width":80,"height":24}\n[0,"o","$ ls\\r\\n"]\n[1,"i","pw"]\n[2,"o","file\\r\\n"]\n';

async function record(
  over: Partial<Parameters<typeof startRecording>[0]> = {},
  data = CAST,
): Promise<number> {
  const live = await startRecording(
    {
      hostId: 1,
      target: "web-1",
      userId: "user-1",
      protocol: "ssh",
      format: "asciicast",
      ...over,
    },
    () => {},
  );
  live.write(data);
  await live.finish({ terminatedByOwner: true });
  return live.id;
}

const raw = (
  route: string,
  headers: Record<string, string> = {},
  method = "GET",
) =>
  fetch(`${server.url}${route}`, {
    method,
    headers: { "x-test-user": "user-1", ...headers },
  });

const auditor = () => server.permissions.add("audit");
const admin = () => server.permissions.add("admin.plugins.manage");
const change = (id: number, column: string, value: unknown) =>
  server.sqlite
    .prepare(
      `UPDATE p_session_recording_session_recordings SET ${column} = ? WHERE id = ?`,
    )
    .run(value, id);

describe("who sees a recording", () => {
  it("lists the caller's own, without its key or its path", async () => {
    const id = await record();
    await record({ userId: "user-2" });
    const { status, body } = await server.request("GET", "/");
    expect(status).toBe(200);
    expect(body.logs).toHaveLength(1);
    expect(body.logs[0]).toMatchObject({
      id,
      username: "user-1",
      target: "web-1",
      encrypted: true,
      cutShort: null,
      hold: false,
      flags: [],
    });
    expect(body.logs[0]).not.toHaveProperty("recordingPath");
    expect(JSON.stringify(body)).not.toMatch(/psenc|plugin-data|wrappedKey/);
  });

  it("keeps another person's recording away on every route", async () => {
    const id = await record({ userId: "user-2" });
    admin();
    for (const [method, route] of [
      ["GET", `/${id}`],
      ["GET", `/${id}/content`],
      ["GET", `/${id}/content?format=text&purpose=download`],
      ["GET", `/${id}/index`],
      ["GET", `/${id}/search?q=file`],
      ["GET", `/${id}/access`],
      ["POST", `/${id}/verify`],
      ["PUT", `/${id}/hold`],
      ["DELETE", `/${id}`],
    ]) {
      expect([route, (await server.request(method, route)).status]).toEqual([
        route,
        404,
      ]);
    }
    expect((await server.request("GET", "/?scope=all")).status).toBe(403);
    const own = await server.request("GET", "/?userId=user-2");
    expect(own.body.logs).toEqual([]);
    expect(core.audits).toEqual([]);
  });

  it("shows everyone's to people with the audit permission", async () => {
    auditor();
    const a = await record({ startedAt: Date.UTC(2026, 10, 1) });
    const b = await record({ userId: "user-2", protocol: "rdp", hostId: 2 });
    const list = async (query: string) =>
      (await server.request("GET", `/?scope=all${query}`)).body.logs.map(
        (log: { id: number }) => log.id,
      );
    expect(await list("")).toEqual([b, a]);
    expect(await list("&userId=user-2")).toEqual([b]);
    expect(await list("&hostId=1")).toEqual([a]);
    expect(await list("&protocol=rdp")).toEqual([b]);
    expect(await list("&to=2026-11-15T00:00:00.000Z")).toEqual([a]);
    expect(await list("&from=2026-11-15T00:00:00.000Z")).toEqual([b]);
    expect(await list("&limit=1&offset=1")).toEqual([a]);
    expect((await server.request("GET", `/${b}`)).status).toBe(200);
  });

  it("searches by host, person and type, and says how many match", async () => {
    auditor();
    const a = await record();
    const b = await record({
      target: "db_50%",
      userId: "user-2",
      protocol: "rdp",
    });
    const old = await record({ hostId: 1 });
    change(old, "target", null);
    const find = async (search: string, more = "") => {
      const { body } = await server.request(
        "GET",
        `/?scope=all&search=${encodeURIComponent(search)}${more}`,
      );
      return [body.total, ...body.logs.map((log: { id: number }) => log.id)];
    };
    expect(await find("WEB")).toEqual([2, old, a]);
    expect(await find("user-2")).toEqual([1, b]);
    expect(await find("rdp")).toEqual([1, b]);
    expect(await find("_50%")).toEqual([1, b]);
    expect(await find("%")).toEqual([1, b]);
    expect(await find("nothing")).toEqual([0]);
    expect(await find("", "&limit=1")).toEqual([3, old]);
  });

  it("sorts by any column, and by time for one it doesn't know", async () => {
    const a = await record({ target: "b" }, CAST + "\n".repeat(50));
    const b = await record({ target: "a" });
    const c = await record({ target: "c" });
    const sorted = async (query: string) =>
      (await server.request("GET", `/?${query}`)).body.logs.map(
        (log: { id: number }) => log.id,
      );
    expect(await sorted("sort=target&order=asc")).toEqual([b, a, c]);
    expect(await sorted("sort=target")).toEqual([c, a, b]);
    expect((await sorted("sort=sizeBytes"))[0]).toBe(a);
    expect(await sorted("sort=wrappedKey")).toEqual([c, b, a]);
  });

  it("needs the view permission, except to ask what applies", async () => {
    server.permissions.clear();
    expect((await server.request("GET", "/")).status).toBe(403);
    core.admin("forceRecording", "all");
    expect((await server.request("GET", "/policy")).body).toEqual({
      on: true,
      required: true,
      typedKeys: false,
    });
  });

  it("answers bad ids and unknown ones", async () => {
    expect((await server.request("GET", "/abc")).status).toBe(400);
    expect((await server.request("GET", "/99")).status).toBe(404);
  });

  it("does not say what went wrong inside", async () => {
    core.settingsFail = true;
    const { status, body } = await server.request("GET", "/policy");
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("database");
  });
});

describe("reading a recording", () => {
  it("streams it decrypted, and notes one view", async () => {
    const id = await record();
    const response = await raw(`/${id}/content`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/x-asciicast",
    );
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe(CAST);
    // Seeking reads further ranges of the same view.
    await raw(`/${id}/content`, { range: "bytes=5-9" });
    expect(core.audits).toEqual([
      expect.objectContaining({
        userId: "user-1",
        action: "recording_viewed",
        resourceId: String(id),
        resourceName: "user-1 on web-1",
      }),
    ]);
  });

  it("answers byte ranges for seeking", async () => {
    const id = await record();
    const range = async (value: string) => {
      const response = await raw(`/${id}/content`, { range: value });
      return [
        response.status,
        response.headers.get("content-range"),
        await response.text(),
      ];
    };
    const size = CAST.length;
    expect(await range("bytes=0-9")).toEqual([
      206,
      `bytes 0-9/${size}`,
      CAST.slice(0, 10),
    ]);
    expect(await range(`bytes=${size - 4}-`)).toEqual([
      206,
      `bytes ${size - 4}-${size - 1}/${size}`,
      CAST.slice(-4),
    ]);
    expect((await range("bytes=-4"))[2]).toBe(CAST.slice(-4));
    expect(await range(`bytes=${size}-`)).toEqual([416, `bytes */${size}`, ""]);
  });

  it("answers a HEAD without counting it as a view", async () => {
    const id = await record();
    const response = await raw(`/${id}/content`, {}, "HEAD");
    expect(response.headers.get("content-length")).toBe(String(CAST.length));
    expect(core.audits).toEqual([]);
  });

  it("downloads as a file named after the host and the time", async () => {
    const id = await record({
      target: 'we"b/1',
      startedAt: Date.UTC(2026, 11, 22, 10, 5),
    });
    const response = await raw(`/${id}/content?purpose=download`);
    expect(response.headers.get("content-disposition")).toBe(
      "attachment; filename=we-b-1-2026-12-22-10-05-00.cast",
    );
    expect(core.audits[0].action).toBe("recording_downloaded");
  });

  it("makes plain text of a terminal, with times when asked", async () => {
    const id = await record({ startedAt: Date.UTC(2026, 11, 22, 10) });
    const plain = await raw(`/${id}/content?format=text&purpose=download`);
    expect(plain.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(plain.headers.get("content-disposition")).toContain(".txt");
    expect(await plain.text()).toBe("$ ls\nfile\n");
    const timed = await raw(`/${id}/content?format=text&timestamps=true`);
    expect(await timed.text()).toBe(
      "[2026-12-22T10:00:00.000Z] $ ls\n[2026-12-22T10:00:02.000Z] file\n",
    );
  });

  it("gives a remote desktop recording raw only", async () => {
    const id = await record(
      { protocol: "rdp", format: "guacamole" },
      "4.sync,1.1;",
    );
    const response = await raw(`/${id}/content?purpose=download`);
    expect(response.headers.get("content-type")).toBe(
      "application/vnd.apache.guacamole.recording",
    );
    expect(response.headers.get("content-disposition")).toContain(".guac");
    expect(await response.text()).toBe("4.sync,1.1;");
    expect((await raw(`/${id}/content?format=text`)).status).toBe(400);
  });

  it("says when the file is gone", async () => {
    const id = await record();
    fs.rmSync(core.folder, { recursive: true });
    expect((await raw(`/${id}/content`)).status).toBe(404);
  });

  it("never reads a file outside the recording folders", async () => {
    const secret = path.join(core.dir, "secret");
    fs.writeFileSync(secret, "keep out");
    const id = await record();
    change(id, "wrapped_key", null);
    change(id, "recording_path", secret);
    expect((await raw(`/${id}/content`)).status).toBe(404);
    change(id, "recording_path", `${core.folder}/../../../secret`);
    expect((await raw(`/${id}/content`)).status).toBe(404);
  });

  it("has nothing to say about a key that can't be read", async () => {
    const id = await record();
    change(id, "wrapped_key", "psenc:v1:session-recording:a:b:c");
    const { status, body } = await server.request("GET", `/${id}/content`);
    expect(status).toBe(500);
    expect(body).toEqual({ error: "Failed to read the recording" });
  });

  it("tells whether the host shows times", async () => {
    const id = await record();
    const times = async () =>
      (await server.request("GET", `/${id}`)).body.log.includeOutputTimestamps;
    expect(await times()).toBe(false);
    core.host(1, "includeOutputTimestamps", true);
    expect(await times()).toBe(true);
  });
});

describe("seeking and finding", () => {
  it("tells how long a recording is without counting a view", async () => {
    const id = await record();
    const { body } = await server.request("GET", `/${id}/index`);
    expect(body).toEqual({
      startMs: 0,
      durationMs: 2000,
      sizeBytes: CAST.length,
      points: [],
    });
    expect(core.audits).toEqual([]);
  });

  it("finds text in a terminal, and counts that as a view", async () => {
    const id = await record();
    const { body } = await server.request("GET", `/${id}/search?q=FILE`);
    expect(body).toEqual({ matches: [{ at: 2, line: "file" }], more: false });
    expect(core.audits.map((a) => a.action)).toEqual(["recording_viewed"]);
    const typed = await server.request("GET", `/${id}/search?q=pw`);
    expect(typed.body.matches).toEqual([]);
  });

  it("needs a text to find and a terminal to find it in", async () => {
    const id = await record();
    expect((await server.request("GET", `/${id}/search?q=`)).status).toBe(400);
    const desktop = await record(
      { protocol: "rdp", format: "guacamole" },
      "4.sync,1.1;",
    );
    expect((await server.request("GET", `/${desktop}/search?q=a`)).status).toBe(
      400,
    );
  });

  it("says when the file is gone", async () => {
    const id = await record();
    fs.rmSync(core.folder, { recursive: true });
    expect((await server.request("GET", `/${id}/index`)).status).toBe(404);
    expect((await server.request("GET", `/${id}/search?q=a`)).status).toBe(404);
  });
});

describe("checking for changes", () => {
  const verify = async (id: number) =>
    (await server.request("POST", `/${id}/verify`)).body.status;
  const file = (id: number) =>
    (
      server.sqlite
        .prepare(
          "SELECT recording_path AS f FROM p_session_recording_session_recordings WHERE id = ?",
        )
        .get(id) as { f: string }
    ).f;

  it("tells an untouched file from a changed one", async () => {
    const id = await record();
    expect(await verify(id)).toBe("ok");
    const bytes = fs.readFileSync(file(id));
    bytes[bytes.length - 1] ^= 1;
    fs.writeFileSync(file(id), bytes);
    expect(await verify(id)).toBe("changed");
    expect(server.notifications).toEqual([
      expect.objectContaining({
        severity: "critical",
        audience: { permission: "session-recording.audit" },
      }),
    ]);
    fs.unlinkSync(file(id));
    expect(await verify(id)).toBe("missing");
    expect(core.audits.map((a) => a.details)).toEqual([
      "ok",
      "changed",
      "missing",
    ]);
  });

  it("does not guess for one made before there were checks", async () => {
    const id = await record();
    change(id, "sha256", null);
    expect(await verify(id)).toBe("unknown");
  });
});

describe("hold, history and delete", () => {
  it("only admins delete, and it goes to the audit log", async () => {
    const id = await record();
    expect((await server.request("DELETE", `/${id}`)).status).toBe(403);
    admin();
    expect((await server.request("DELETE", `/${id}`)).status).toBe(200);
    expect((await server.request("GET", `/${id}`)).status).toBe(404);
    expect(
      fs.readdirSync(path.join(core.folder, "session_logs", "user-1")),
    ).toEqual([]);
    expect(core.audits.map((a) => a.action)).toEqual(["recording_deleted"]);
  });

  it("keeps one on hold and one that is still being made", async () => {
    admin();
    const id = await record();
    expect(
      (await server.request("PUT", `/${id}/hold`, { body: { hold: true } }))
        .status,
    ).toBe(403);
    auditor();
    await server.request("PUT", `/${id}/hold`, { body: { hold: true } });
    expect((await server.request("DELETE", `/${id}`)).status).toBe(409);
    await server.request("PUT", `/${id}/hold`, { body: { hold: false } });
    expect((await server.request("DELETE", `/${id}`)).status).toBe(200);
    expect(core.audits.map((a) => a.action)).toEqual([
      "recording_hold_on",
      "recording_hold_off",
      "recording_deleted",
    ]);

    const live = await startRecording(
      {
        hostId: 1,
        target: "web-1",
        userId: "user-1",
        protocol: "ssh",
        format: "asciicast",
      },
      () => {},
    );
    expect((await server.request("DELETE", `/${live.id}`)).status).toBe(409);
    await live.finish();
  });

  it("shows who opened it to auditors", async () => {
    const id = await record();
    await raw(`/${id}/content`);
    expect((await server.request("GET", `/${id}/access`)).status).toBe(403);
    auditor();
    const { body } = await server.request("GET", `/${id}/access`);
    expect(body.access).toEqual([
      expect.objectContaining({
        recordingId: id,
        username: "user-1",
        action: "viewed",
      }),
    ]);
  });

  it("alerts auditors when an admin asked for that", async () => {
    auditor();
    const own = await record();
    const other = await record({ userId: "user-2" });
    core.admin("alertOnAccess", "others");
    await raw(`/${own}/content`);
    expect(server.notifications).toEqual([]);
    await raw(`/${other}/content?purpose=download`);
    expect(server.notifications.map((n) => n.title)).toEqual([
      "user-1 downloaded a session of user-2 on web-1",
    ]);
    core.admin("alertOnAccess", "all");
    await raw(`/${own}/content`);
    expect(server.notifications).toHaveLength(2);
  });
});

describe("the feature around it", () => {
  it("checks the folder when the settings are saved", async () => {
    const save = (folder: string) =>
      validateSettingsSave(manifest.id, "admin", null, { folder });
    expect(await save(path.join(core.dir, "ok"))).toEqual({});
    expect(await save("")).toEqual({});
    expect(await save("recordings")).toEqual({
      folder: "Enter the full path of a folder",
    });
    expect(await save(path.join(core.dir, "data"))).toEqual({
      folder: "Recordings can't be kept in this folder",
    });
  });

  it("applies new limits right away", async () => {
    const id = await record({ startedAt: Date.now() - 20 * 86_400_000 });
    core.admin("retentionDays", 7);
    await server.ctx.settings.set("retentionDays", 7);
    await vi.waitFor(async () =>
      expect((await server.request("GET", `/${id}`)).status).toBe(404),
    );
  });

  it("keeps the recordings of a deleted account, for auditors", async () => {
    const id = await record({ userId: "user-2" });
    pluginEvents.emit(TOPICS.userDeleted, { userId: "user-2" });
    auditor();
    await vi.waitFor(async () =>
      expect((await server.request("GET", `/${id}`)).body.log).toMatchObject({
        userId: null,
        username: "user-2",
      }),
    );
  });
});

it("parses byte ranges", () => {
  expect(parseRange(undefined, 10)).toBeNull();
  expect(parseRange("bytes=-", 10)).toBeNull();
  expect(parseRange("bytes=0-1,4-5", 10)).toBeNull();
  expect(parseRange("bytes=2-4", 10)).toEqual({ start: 2, end: 5 });
  expect(parseRange("bytes=2-400", 10)).toEqual({ start: 2, end: 10 });
  expect(parseRange("bytes=-400", 10)).toEqual({ start: 0, end: 10 });
  expect(parseRange("bytes=-0", 10)).toBe("bad");
  expect(parseRange("bytes=5-2", 10)).toBe("bad");
  expect(parseRange("bytes=0-", 0)).toBe("bad");
});

describe("notes", () => {
  const notes = async (id: number) =>
    (await server.request("GET", `/${id}/notes`)).body.notes;
  const add = (id: number, body: unknown = { at: 1500, text: " look " }) =>
    server.request("POST", `/${id}/notes`, { body });
  const rows = () =>
    server.sqlite.prepare("SELECT * FROM p_session_recording_notes").all();
  /** A note someone else wrote on this recording. */
  const theirs = (recordingId: number) =>
    Number(
      server.sqlite
        .prepare(
          "INSERT INTO p_session_recording_notes (recording_id, user_id, username, at, note) VALUES (?, 'user-9', 'boss', 10, 'theirs')",
        )
        .run(recordingId).lastInsertRowid,
    );

  it("are added, listed by time, changed and deleted by their author", async () => {
    const id = await record();
    expect((await add(id, { at: 2000, text: "later" })).status).toBe(200);
    const { body } = await add(id);
    expect(body.note).toEqual({
      id: body.note.id,
      at: 1500,
      username: "user-1",
      text: "look",
      mine: true,
    });
    expect((await notes(id)).map((n: { text: string }) => n.text)).toEqual([
      "look",
      "later",
    ]);
    const route = `/${id}/notes/${body.note.id}`;
    expect(
      (await server.request("PUT", route, { body: { text: "<b>seen</b>" } }))
        .status,
    ).toBe(200);
    expect((await notes(id))[0].text).toBe("<b>seen</b>");
    expect((await server.request("DELETE", route)).status).toBe(200);
    expect(await notes(id)).toHaveLength(1);
    expect((await server.request("DELETE", route)).status).toBe(404);
  });

  it("are in the audit log without their text", async () => {
    const id = await record();
    const { body } = await add(id, { at: 0, text: "secret words" });
    const route = `/${id}/notes/${body.note.id}`;
    await server.request("PUT", route, { body: { text: "other words" } });
    await server.request("DELETE", route);
    expect(core.audits.map((a) => a.action)).toEqual([
      "recording_note_added",
      "recording_note_changed",
      "recording_note_deleted",
    ]);
    expect(core.audits[0]).toMatchObject({
      resourceId: String(id),
      details: `Note ${body.note.id} by user-1`,
    });
    expect(JSON.stringify(core.audits)).not.toContain("words");
  });

  it("leave the file and its checksum as they were", async () => {
    const id = await record();
    const before = (await server.request("GET", `/${id}`)).body.log.sha256;
    const file = (await raw(`/${id}/content`)).arrayBuffer();
    const bytes = await file;
    await add(id);
    expect((await server.request("GET", `/${id}`)).body.log.sha256).toBe(
      before,
    );
    expect(await (await raw(`/${id}/content`)).arrayBuffer()).toEqual(bytes);
    expect((await server.request("POST", `/${id}/verify`)).body.status).toBe(
      "ok",
    );
  });

  it("can't be read or written by someone who can't watch", async () => {
    const id = await record({ userId: "user-2" });
    const note = theirs(id);
    admin();
    for (const [method, route] of [
      ["GET", `/${id}/notes`],
      ["POST", `/${id}/notes`],
      ["PUT", `/${id}/notes/${note}`],
      ["DELETE", `/${id}/notes/${note}`],
    ]) {
      const res = await server.request(method, route, {
        body: { at: 1, text: "mine now" },
      });
      expect([method, res.status]).toEqual([method, 404]);
    }
    expect(rows()).toEqual([expect.objectContaining({ note: "theirs" })]);
  });

  it("of others are read by the owner, changed by nobody, deleted by an admin", async () => {
    const id = await record();
    const note = theirs(id);
    const route = `/${id}/notes/${note}`;
    expect(await notes(id)).toEqual([
      expect.objectContaining({ username: "boss", mine: false }),
    ]);
    auditor();
    expect(
      (await server.request("PUT", route, { body: { text: "x" } })).status,
    ).toBe(403);
    expect((await server.request("DELETE", route)).status).toBe(403);
    admin();
    expect(
      (await server.request("PUT", route, { body: { text: "x" } })).status,
    ).toBe(403);
    expect((await server.request("DELETE", route)).status).toBe(200);
  });

  it("belong to one recording", async () => {
    const a = await record();
    const b = await record();
    const { body } = await add(a);
    const wrong = `/${b}/notes/${body.note.id}`;
    expect((await server.request("DELETE", wrong)).status).toBe(404);
    expect(
      (await server.request("PUT", wrong, { body: { text: "x" } })).status,
    ).toBe(404);
  });

  it("are kept on a hold: adding works, changing and deleting don't", async () => {
    const id = await record();
    const { body } = await add(id);
    auditor();
    admin();
    await server.request("PUT", `/${id}/hold`, { body: { hold: true } });
    const route = `/${id}/notes/${body.note.id}`;
    expect(
      (await server.request("PUT", route, { body: { text: "x" } })).status,
    ).toBe(409);
    expect((await server.request("DELETE", route)).status).toBe(409);
    expect((await add(id, { at: 1, text: "more" })).status).toBe(200);
    expect(await notes(id)).toHaveLength(2);
  });

  it("need a text of up to 500 characters and a time", async () => {
    const id = await record();
    for (const bad of [
      { at: 1, text: "  " },
      { at: 1, text: "x".repeat(501) },
      { at: 1, text: 7 },
      { at: -1, text: "x" },
      { at: 1.5, text: "x" },
      { at: "1", text: "x" },
      { at: 3e9, text: "x" },
    ]) {
      expect([bad, (await add(id, bad)).status]).toEqual([bad, 400]);
    }
    expect((await add(id, { at: 1, text: "x".repeat(500) })).status).toBe(200);
    change(id, "format", "text");
    expect((await add(id)).status).toBe(400);
  });

  it("wait until the session is over", async () => {
    const live = await startRecording(
      {
        hostId: 1,
        target: "web-1",
        userId: "user-1",
        protocol: "ssh",
        format: "asciicast",
      },
      () => {},
    );
    expect((await add(live.id)).status).toBe(409);
    await live.finish();
    expect((await add(live.id)).status).toBe(200);
  });

  it("are found by the list search", async () => {
    const id = await record();
    await record();
    await add(id, { at: 1, text: "The Deploy broke" });
    const { body } = await server.request("GET", "/?search=deploy");
    expect([body.total, body.logs[0].id]).toEqual([1, id]);
  });

  it("go away with the recording, deleted by hand or by age", async () => {
    admin();
    const a = await record();
    const b = await record({ startedAt: Date.now() - 100 * 86_400_000 });
    const c = await record();
    await add(a);
    await add(b);
    await add(c);
    expect((await server.request("DELETE", `/${a}`)).status).toBe(200);
    core.admin("retentionDays", 30);
    const recorder = createRecorder({
      log: server.ctx.log,
      repository: createRepository(server.ctx),
    });
    await recorder.sweep();
    expect(rows()).toEqual([expect.objectContaining({ recording_id: c })]);
  });

  it("keep their name when the account is gone", async () => {
    const id = await record();
    await add(id);
    await pluginEvents.emit(TOPICS.userDeleted, { userId: "user-1" });
    await vi.waitFor(() =>
      expect(rows()).toEqual([
        expect.objectContaining({ user_id: null, username: "user-1" }),
      ]),
    );
  });
});
