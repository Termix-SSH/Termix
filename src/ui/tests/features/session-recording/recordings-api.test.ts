import { beforeEach, describe, expect, it, vi } from "vitest";
import { recording } from "./sample";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
const pluginFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/plugin-transport", () => ({
  createPluginApi: () => ({ get, post, put, delete: remove }),
  pluginFetch,
}));

import * as api from "@/features/session-recording/recordings-api";

beforeEach(() => vi.clearAllMocks());

describe("the recordings API", () => {
  it("asks for a page of a sorted and filtered list", async () => {
    get.mockResolvedValue({ data: { logs: [], total: 0 } });
    await api.listRecordings({
      everyone: true,
      ascending: false,
      sort: "startedAt",
      search: "web",
      limit: 100,
      offset: 200,
    });
    expect(get).toHaveBeenCalledWith("/", {
      params: {
        scope: "all",
        order: "desc",
        sort: "startedAt",
        search: "web",
        limit: 100,
        offset: 200,
      },
    });
  });

  it("takes the longer of the file's and the session's length", async () => {
    const index = { startMs: 0, sizeBytes: 9, points: [], durationMs: 3000 };
    get.mockResolvedValue({ data: index });
    expect((await api.getRecordingIndex(recording())).durationMs).toBe(120_000);
    expect(
      (await api.getRecordingIndex(recording({ duration: null }))).durationMs,
    ).toBe(3000);
  });

  it("reads parts of the file, and only parts", async () => {
    pluginFetch.mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2, 3]), { status: 206 }),
    );
    const source = api.recordingSource(7, 3);
    expect([...(await source.read(0, 3))]).toEqual([1, 2, 3]);
    expect(pluginFetch).toHaveBeenCalledWith(
      "session-recording",
      "/7/content",
      {
        headers: { Range: "bytes=0-2" },
      },
    );
    pluginFetch.mockResolvedValueOnce(new Response("all of it"));
    await expect(api.recordingSource(7, 3).read(0, 3)).rejects.toThrow("200");
  });

  it("downloads a file and tells how far it is", async () => {
    const signal = new AbortController().signal;
    const onBytes = vi.fn();
    pluginFetch.mockResolvedValueOnce(
      new Response("hello", { headers: { "Content-Type": "text/plain" } }),
    );
    const file = await api.downloadRecording(7, "timedText", {
      onBytes,
      signal,
    });
    expect(file.size).toBe(5);
    expect(file.type).toBe("text/plain");
    expect(onBytes).toHaveBeenLastCalledWith(5);
    expect(pluginFetch.mock.calls[0][1]).toBe(
      "/7/content?purpose=download&format=text&timestamps=true",
    );
    pluginFetch.mockResolvedValueOnce(new Response("", { status: 404 }));
    await expect(
      api.downloadRecording(7, "raw", { onBytes, signal }),
    ).rejects.toThrow("404");
  });

  it("covers the smaller requests", async () => {
    const signal = new AbortController().signal;
    get.mockResolvedValueOnce({ data: { log: recording() } });
    expect((await api.getRecording(7)).id).toBe(7);
    get.mockResolvedValueOnce({ data: { access: [] } });
    expect(await api.listAccess(7)).toEqual([]);
    get.mockResolvedValueOnce({ data: { matches: [], more: false } });
    await api.searchRecording(7, "a b", signal);
    expect(get).toHaveBeenLastCalledWith("/7/search", {
      params: { q: "a b" },
      signal,
    });
    post.mockResolvedValueOnce({ data: { status: "ok" } });
    expect(await api.verifyRecording(7)).toBe("ok");
    await api.holdRecording(7, true);
    expect(put).toHaveBeenCalledWith("/7/hold", { hold: true });
    await api.deleteRecording(7);
    expect(remove).toHaveBeenCalledWith("/7");
  });
});
