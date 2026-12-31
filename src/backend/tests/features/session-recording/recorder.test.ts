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
const { createRepository } =
  await import("../../../features/session-recording/repository.js");
const { createRecorder, setRunningRecorder, startRecording, unwrapKey } =
  await import("../../../features/session-recording/recorder.js");
const { openPlain } =
  await import("../../../features/session-recording/crypto.js");
const { castToText } =
  await import("../../../features/session-recording/text.js");

type Recorder = ReturnType<typeof createRecorder>;
type Repository = ReturnType<typeof createRepository>;

let server: FeatureServer;
let repository: Repository;
let recorder: Recorder;
const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const DAY = 24 * 60 * 60 * 1000;
const SSH = {
  hostId: 1,
  target: "web-1",
  userId: "user-1",
  protocol: "ssh",
  format: "asciicast" as const,
};

beforeEach(async () => {
  core.setUp();
  vi.clearAllMocks();
  server = await startFeature({
    manifest,
    migrations,
    // Only the tables; the recorder under test is made below.
    load: async () => ({ start: async () => {} }),
    before: (sqlite) => {
      sqlite.exec("ALTER TABLE ssh_data ADD COLUMN ip TEXT");
      sqlite.exec("INSERT INTO ssh_data (id, name) VALUES (1, 'web-1')");
    },
  });
  repository = createRepository(server.ctx);
  recorder = createRecorder({ log, repository });
});
afterEach(async () => {
  setRunningRecorder(null);
  await server.close();
  core.tearDown();
});

const row = async (id: number) => (await repository.findById(id))!;

async function record(
  size = 10,
  daysAgo = 0,
  over: Partial<typeof SSH> = {},
): Promise<number> {
  const live = await recorder.open(
    { ...SSH, ...over, startedAt: Date.now() - daysAgo * DAY },
    () => {},
  );
  live.write("x".repeat(size));
  await live.finish({ terminatedByOwner: true });
  return live.id;
}

async function read(id: number): Promise<string> {
  const { recordingPath, wrappedKey } = await row(id);
  let text = "";
  const file = await openPlain(recordingPath!, await unwrapKey(wrappedKey));
  for await (const chunk of file.read()) text += chunk;
  return text;
}

describe("one recording", () => {
  it("is saved with who, what and how it ended", async () => {
    const live = await recorder.open(SSH, () => {});
    expect(recorder.isLive(live.id)).toBe(true);
    live.write("hello");
    await live.finish({ terminatedByOwner: true, terminationReason: "closed" });
    await live.finish({ terminationReason: "again" });
    expect(recorder.isLive(live.id)).toBe(false);

    const saved = await row(live.id);
    expect(saved).toMatchObject({
      hostId: 1,
      userId: "user-1",
      username: "user-1",
      target: "web-1",
      protocol: "ssh",
      format: "asciicast",
      terminationReason: "closed",
      cutShort: null,
      sizeBytes: 5,
    });
    expect(saved.wrappedKey).toMatch(/^psenc:v1:session-recording:/);
    expect(saved.recordingPath).toMatch(
      new RegExp(`${path.sep}session_logs${path.sep}user-1${path.sep}`),
    );
    expect(await read(live.id)).toBe("hello");
  });

  it("is plain when an admin turned encryption off", async () => {
    core.admin("encryptRecordings", false);
    const id = await record(3);
    const saved = await row(id);
    expect(saved.wrappedKey).toBeNull();
    expect(fs.readFileSync(saved.recordingPath!, "utf8")).toBe("xxx");
  });

  it("goes to the folder an admin chose", async () => {
    core.admin("folder", path.join(core.dir, "chosen"));
    const id = await record();
    expect((await row(id)).recordingPath).toContain(
      path.join(core.dir, "chosen"),
    );
  });

  it("needs no saved host, and outlives the one it had", async () => {
    const quick = await record(1, 0, { hostId: 99, target: "10.0.0.5" });
    expect(await row(quick)).toMatchObject({
      hostId: null,
      target: "10.0.0.5",
    });
    const id = await record();
    server.sqlite.exec("DELETE FROM ssh_data WHERE id = 1");
    expect(await row(id)).toMatchObject({ hostId: null, target: "web-1" });
  });

  it("leaves nothing behind when it is discarded", async () => {
    const live = await recorder.open(SSH, () => {});
    const { recordingPath } = await row(live.id);
    await live.discard();
    expect(await repository.findById(live.id)).toBeNull();
    expect(fs.existsSync(recordingPath!)).toBe(false);
  });

  it("does not start when its row can't be saved", async () => {
    server.sqlite.exec(
      "ALTER TABLE p_session_recording_session_recordings RENAME TO gone",
    );
    await expect(recorder.open(SSH, () => {})).rejects.toMatchObject({
      reason: "failed",
    });
    const dir = path.join(core.folder, "session_logs", "user-1");
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("is cut short when the disk is full, and says so once", async () => {
    recorder = createRecorder({
      log,
      repository,
      io: {
        append: async (handle, data) => {
          if (data.length > 1000) {
            throw Object.assign(new Error("full"), { code: "ENOSPC" });
          }
          await handle.appendFile(data);
        },
      },
    });
    const onCut = vi.fn();
    const live = await recorder.open(SSH, onCut);
    live.write("kept");
    await live.settled();
    live.write("y".repeat(2000));
    await live.settled();
    expect(onCut).toHaveBeenCalledExactlyOnceWith("diskFull");
    await vi.waitFor(async () =>
      expect(await row(live.id)).toMatchObject({
        cutShort: "diskFull",
        sizeBytes: 4,
      }),
    );
    expect((await row(live.id)).endedAt).not.toBeNull();
    expect(await read(live.id)).toBe("kept");
  });

  it("says in the log why a recording could not start", async () => {
    const root = path.join(
      process.env.DATA_DIR!,
      "plugin-data",
      "session-recording",
    );
    fs.mkdirSync(root, { recursive: true });
    // A file where the folder belongs, like a folder of another user.
    fs.writeFileSync(path.join(root, "session_logs"), "");
    await expect(recorder.open(SSH, vi.fn())).rejects.toMatchObject({
      reason: "failed",
    });
    expect(log.error).toHaveBeenCalledWith(
      "Could not start a session recording",
      expect.objectContaining({ code: expect.any(String) }),
    );
  });

  it("can't start when nothing runs that could write it", async () => {
    await expect(startRecording(SSH, () => {})).rejects.toMatchObject({
      reason: "failed",
    });
    setRunningRecorder(recorder);
    const live = await startRecording(SSH, () => {});
    await live.finish();
  });
});

describe("when Termix stops", () => {
  it("ends what is running, marked as cut short", async () => {
    const live = await recorder.open(SSH, () => {});
    live.write("until here");
    await recorder.stopAll();
    expect((await row(live.id)).cutShort).toBe("stopped");
    expect(await read(live.id)).toBe("until here");
  });

  it("closes after a crash what was still open, and keeps what is on disk", async () => {
    const live = await recorder.open(SSH, () => {});
    live.write("before the crash");
    await live.settled();

    const after = createRecorder({ log, repository });
    await after.recover();
    const saved = await row(live.id);
    expect(saved.cutShort).toBe("stopped");
    expect(saved.endedAt).not.toBeNull();
    expect(saved.sizeBytes).toBeGreaterThan(0);
    expect(await read(live.id)).toBe("before the crash");
    await live.finish();
  });

  it("plays up to where a killed server stopped writing", async () => {
    const live = await recorder.open(SSH, () => {});
    const line = (at: number, text: string) =>
      `${JSON.stringify([at, "o", `${text}\r\n`])}\n`;
    live.write(line(1, "kept"));
    await live.settled();
    const file = (await row(live.id)).recordingPath!;
    const whole = fs.statSync(file).size;
    live.write(line(2, "half written"));
    await live.settled();
    // What a kill in the middle of a write leaves.
    fs.truncateSync(file, whole + 30);

    await createRecorder({ log, repository }).recover();

    const { recordingPath, wrappedKey } = await row(live.id);
    const plain = await openPlain(recordingPath!, await unwrapKey(wrappedKey));
    let text = "";
    for await (const piece of castToText(plain.read(), null)) text += piece;
    expect(text).toBe("kept\n");
    await live.finish();
  });

  it("reads one that was killed before anything was in it", async () => {
    const live = await recorder.open(SSH, () => {});
    const file = (await row(live.id)).recordingPath!;
    for (const size of [3, 0]) {
      fs.truncateSync(file, size);
      expect(await read(live.id)).toBe("");
    }
    fs.writeFileSync(file, "no");
    await expect(read(live.id)).rejects.toThrow("Not an encrypted recording");
    await live.finish();
  });

  it("closes one whose file is gone too", async () => {
    const live = await recorder.open(SSH, () => {});
    fs.unlinkSync((await row(live.id)).recordingPath!);
    await createRecorder({ log, repository }).recover();
    expect(await row(live.id)).toMatchObject({
      cutShort: "stopped",
      sizeBytes: 0,
    });
    await live.finish();
  });
});

describe("the limits", () => {
  const ids = async () => (await repository.list({})).map((r) => r.id).sort();

  it("remove what is older than the age limit, with its file", async () => {
    const old = await record(1, 31);
    const { recordingPath } = await row(old);
    const recent = await record(1, 29);
    await recorder.sweep();
    expect(await ids()).toEqual([recent]);
    expect(fs.existsSync(recordingPath!)).toBe(false);
  });

  it("follow the age an admin set, and 30 days for a broken value", async () => {
    core.admin("retentionDays", 0);
    const a = await record(1, 20);
    await recorder.sweep();
    expect(await ids()).toEqual([a]);
    core.admin("retentionDays", 7);
    await recorder.sweep();
    expect(await ids()).toEqual([]);
  });

  it("remove the oldest first once all of them are too large", async () => {
    core.admin("encryptRecordings", false);
    const MB = 1024 * 1024;
    const a = await record(MB, 3);
    const b = await record(MB, 2);
    const c = await record(MB, 1);
    await recorder.sweep();
    expect(await ids()).toEqual([a, b, c]);
    core.admin("maxTotalSizeMb", 2);
    await recorder.sweep();
    expect(await ids()).toEqual([b, c]);
  });

  it("are checked when a recording ends", async () => {
    core.admin("maxTotalSizeMb", 1);
    const a = await record(700_000, 1);
    const b = await record(700_000);
    await vi.waitFor(async () => expect(await ids()).toEqual([b]));
    expect(a).not.toBe(b);
  });

  it("leave one on hold, the newest and a live one alone", async () => {
    core.admin("maxTotalSizeMb", 1);
    const live = await recorder.open(
      { ...SSH, startedAt: Date.now() - 100 * DAY },
      () => {},
    );
    const held = await record(700_000, 90);
    await repository.update(held, { hold: true });
    const newest = await record(1_400_000);
    await recorder.sweep();
    expect(await ids()).toEqual([live.id, held, newest].sort());
    await live.finish();
  });

  it("count files of recordings that never saved a size", async () => {
    core.admin("encryptRecordings", false);
    const a = await record(900_000, 2);
    await repository.update(a, { sizeBytes: null });
    core.admin("maxTotalSizeMb", 1);
    const b = await record(900_000);
    await vi.waitFor(async () => expect(await ids()).toEqual([b]));
  });

  it("keep the row when its file can't be deleted", async () => {
    const id = await record(1, 40);
    const saved = await row(id);
    fs.unlinkSync(saved.recordingPath!);
    fs.mkdirSync(saved.recordingPath!);
    await recorder.sweep();
    expect(await ids()).toEqual([id]);
    expect(log.warn).toHaveBeenCalled();
  });

  it("never throw", async () => {
    core.settingsFail = true;
    await recorder.sweep();
    expect(log.error).toHaveBeenCalled();
  });
});
