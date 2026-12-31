import { beforeEach, describe, expect, it, vi } from "vitest";
import { recording } from "../sample";

const job = vi.hoisted(() => ({
  update: vi.fn(),
  done: vi.fn(),
  fail: vi.fn(),
  stopped: vi.fn(),
}));
const startLocal = vi.hoisted(() => vi.fn());
const saveFile = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({
  downloadRecording: vi.fn(),
  getRecordingIndex: vi.fn(async () => ({ sizeBytes: 5 })),
  recordingSource: vi.fn(() => "source"),
}));
const makeVideo = vi.hoisted(() => vi.fn());
vi.mock("@/jobs", () => ({ jobsStore: () => ({ startLocal }) }));
vi.mock("@/lib/save-file", () => ({ saveFile }));
vi.mock("@/features/session-recording/recordings-api", () => api);
vi.mock("@/features/session-recording/export/video", () => ({ makeVideo }));

import {
  exportRecordings,
  formatsFor,
} from "@/features/session-recording/export/export-jobs";

const names = () => saveFile.mock.calls.map(([name]) => name);

beforeEach(() => {
  vi.clearAllMocks();
  startLocal.mockReturnValue(job);
  api.downloadRecording.mockResolvedValue(new Blob(["x"]));
  makeVideo.mockResolvedValue(new Blob(["v"]));
});

describe("saving recordings", () => {
  it("offers what each kind can be", () => {
    expect(formatsFor(recording())).toEqual(["text", "timedText", "raw"]);
    expect(formatsFor(recording({ format: "guacamole" }))).toEqual([
      "video",
      "raw",
    ]);
    expect(formatsFor(recording({ format: "text" }))).toEqual(["text"]);
  });

  it("names every kind of file", async () => {
    const one = recording({ target: "../My host: ü" });
    await exportRecordings([one], "text");
    await exportRecordings([one], "raw");
    const desktop = recording({ format: "guacamole", target: "pc" });
    await exportRecordings([desktop], "raw");
    await exportRecordings([desktop], "video");
    await exportRecordings([recording({ format: null, target: "?" })], "raw");
    expect(names()).toEqual([
      "My-host-ü-2026-12-22-14-05.txt",
      "My-host-ü-2026-12-22-14-05.cast",
      "pc-2026-12-22-14-05.guac",
      "pc-2026-12-22-14-05.webm",
      "2026-12-22-14-05.txt",
    ]);
    expect(job.done).toHaveBeenCalledTimes(5);
  });

  it("shows how far it is over all of them", async () => {
    api.downloadRecording.mockImplementation(async (_id, _format, options) => {
      options.onBytes(1024);
      return new Blob(["x"]);
    });
    await exportRecordings([recording(), recording({ id: 8 })], "text");
    expect(startLocal.mock.calls[0][0].title.params).toEqual({ count: 2 });
    expect(job.update.mock.calls.map(([{ percent }]) => percent)).toEqual([
      25, 75,
    ]);
  });

  it("goes on after one that failed, and says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.downloadRecording.mockRejectedValueOnce(new Error("gone"));
    await exportRecordings([recording(), recording({ id: 8 })], "text");
    expect(names()).toHaveLength(1);
    expect(job.fail.mock.calls[0][0].params).toEqual({ count: 1 });
    api.downloadRecording.mockRejectedValueOnce(new Error("gone"));
    await exportRecordings([recording()], "text");
    expect(job.fail.mock.calls[1][0].key).toMatch(/export\.failed$/);
  });

  it("can be cancelled", async () => {
    api.downloadRecording.mockImplementation(async (_id, _format, options) => {
      startLocal.mock.calls[0][0].stop();
      options.signal.throwIfAborted();
    });
    await exportRecordings([recording(), recording({ id: 8 })], "text");
    expect(api.downloadRecording).toHaveBeenCalledTimes(1);
    expect(saveFile).not.toHaveBeenCalled();
    expect(job.stopped).toHaveBeenCalled();
    expect(job.fail).not.toHaveBeenCalled();
  });
});
