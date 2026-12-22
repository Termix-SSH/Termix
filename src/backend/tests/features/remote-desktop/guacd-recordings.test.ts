import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createGuacdRecordings,
  guacdRecordingsDir,
} from "../../../features/remote-desktop/guacd-recordings.js";
import type { GuacamoleRecordingMetadata } from "../../../features/remote-desktop/token-service.js";

const fake = vi.hoisted(() => ({
  imported: [] as unknown[][],
  fails: false,
  running: true,
  free: Infinity,
}));

vi.mock("../../../features/session-recording/recorder.js", () => ({
  runningRecorder: () =>
    fake.running
      ? {
          importFile: async (...args: unknown[]) => {
            if (fake.fails) throw new Error("disk full");
            fake.imported.push(args);
          },
        }
      : null,
}));
vi.mock("../../../features/session-recording/writer.js", async (original) => ({
  ...(await original<object>()),
  freeBytes: async () => fake.free,
}));

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
let dir: string;

const recording = (
  over: Partial<GuacamoleRecordingMetadata> = {},
): GuacamoleRecordingMetadata => ({
  hostId: 7,
  target: "Win box",
  required: false,
  userId: "u1",
  protocol: "rdp",
  path: "a.guac",
  startedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const make = () => {
  const made = createGuacdRecordings({
    log: log as never,
    dir,
    checkMs: 10,
    waitMs: 1,
  });
  closers.push(made.close);
  return made;
};
let closers: Array<() => void> = [];
const files = () => fs.readdirSync(dir).sort();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "guacd-rec-"));
  Object.assign(fake, {
    imported: [],
    fails: false,
    running: true,
    free: Infinity,
  });
  vi.clearAllMocks();
});

afterEach(() => {
  closers.forEach((close) => close());
  closers = [];
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("recordings an external guacd writes", () => {
  it("reads them where the plugin did, unless told otherwise", () => {
    expect(guacdRecordingsDir("/data/x", {})).toBe(
      "/data/x/session_recordings/guacamole",
    );
    expect(
      guacdRecordingsDir("/data/x", { GUACD_RECORDING_BACKEND_PATH: "/rec" }),
    ).toBe("/rec");
  });

  it("takes the file over when the session ends", async () => {
    const recordings = make();
    await recordings.begin(recording(), vi.fn());
    fs.writeFileSync(path.join(dir, "a.guac"), "x");
    expect(files()).toEqual(["a.guac", "a.guac.json"]);
    await recordings.finish(recording());
    expect(fake.imported).toEqual([
      [
        {
          hostId: 7,
          target: "Win box",
          userId: "u1",
          protocol: "rdp",
          startedAt: "2026-12-01T10:00:00.000Z",
          endedAt: expect.any(String),
        },
        path.join(dir, "a.guac"),
        { cutShort: null },
      ],
    ]);
    expect(files()).toEqual(["a.guac"]);
  });

  it("takes over what ran when Termix stopped, marked as cut short", async () => {
    await make().begin(recording(), vi.fn());
    fs.writeFileSync(path.join(dir, "a.guac"), "x");
    fs.writeFileSync(path.join(dir, "broken.guac.json"), "{");
    await make().recover();
    expect(fake.imported).toHaveLength(1);
    expect(fake.imported[0][2]).toEqual({ cutShort: "stopped" });
    expect(files()).toEqual(["a.guac", "broken.guac.json"]);
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it("keeps the file and tries again when it can't be taken over", async () => {
    const recordings = make();
    await recordings.begin(recording(), vi.fn());
    fs.writeFileSync(path.join(dir, "a.guac"), "x");
    fake.fails = true;
    await expect(recordings.finish(recording())).rejects.toThrow("disk full");
    expect(files()).toEqual(["a.guac", "a.guac.json"]);
    fake.fails = false;
    await recordings.recover();
    expect(fake.imported).toHaveLength(1);
  });

  it("drops the note of a session guacd recorded nothing for", async () => {
    const recordings = make();
    await recordings.begin(recording(), vi.fn());
    await recordings.finish(recording());
    expect(files()).toEqual([]);
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it("ends a required session when guacd writes no file or the disk is full", async () => {
    for (const full of [false, true]) {
      const end = vi.fn();
      const wanted = recording({ required: true, path: `${full}.guac` });
      // Written first: the check runs right after begin on a slow machine.
      if (full) fs.writeFileSync(path.join(dir, wanted.path), "x");
      const recordings = make();
      await recordings.begin(wanted, end);
      if (full) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(end).not.toHaveBeenCalled();
        fake.free = 0;
      }
      await vi.waitFor(() => expect(end).toHaveBeenCalledOnce());
      expect(end.mock.calls[0][0]).toContain("requires recording");
    }
  });

  it("never touches a file outside its folder", async () => {
    const outside = recording({ path: "../evil.guac" });
    const recordings = make();
    await recordings.begin(outside, vi.fn());
    await recordings.finish(outside);
    fs.writeFileSync(
      path.join(dir, "n.guac.json"),
      JSON.stringify(recording({ path: "../../etc/passwd" })),
    );
    await recordings.recover();
    expect(fake.imported).toEqual([]);
    expect(files()).toEqual(["n.guac.json"]);
  });
});
