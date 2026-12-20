import { afterEach, describe, expect, it, vi } from "vitest";
import { AxiosError } from "axios";
import { createFrameApp } from "@/plugin-frame/frame-app";
import { createFrameRemoteApi } from "@/plugin-frame/frame-remote-api";

function answer(status: number, data: string | ArrayBuffer, type = "") {
  return {
    status,
    statusText: "",
    headers: type ? { "content-type": type } : {},
    data,
  };
}

describe("createFrameRemoteApi", () => {
  it("sends the request through the shell and parses JSON", async () => {
    const call = vi.fn(async () =>
      answer(200, '{"id":"abc"}', "application/json"),
    );
    const api = createFrameRemoteApi(call);
    const { data } = await api.post(
      "/create",
      { hostId: 4 },
      { params: { a: 1 } },
    );
    expect(data).toEqual({ id: "abc" });
    expect(call).toHaveBeenCalledWith("api.remote", [
      expect.objectContaining({
        method: "post",
        url: "/create",
        params: { a: 1 },
        data: JSON.stringify({ hostId: 4 }),
        responseType: "text",
      }),
    ]);
  });

  it("turns form data into entries the shell can rebuild", async () => {
    const call = vi.fn(async () => answer(200, "{}", "application/json"));
    const api = createFrameRemoteApi(call);
    const form = new FormData();
    form.append("path", "/tmp");
    form.append("file", new Blob(["hi"]), "a.txt");
    await api.postForm("/upload", form);
    const sent = (call.mock.calls[0] as unknown[])[1] as [
      { data: { form: unknown[][] } },
    ];
    expect(sent[0].data.form[0]).toEqual(["path", "/tmp"]);
    expect(sent[0].data.form[1][0]).toBe("file");
    expect(sent[0].data.form[1][2]).toBe("a.txt");
  });

  it("rejects an error status with the server's answer", async () => {
    const call = vi.fn(async () =>
      answer(404, '{"error":"Session not found"}', "application/json"),
    );
    const api = createFrameRemoteApi(call);
    const error = await api.get("/missing").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AxiosError);
    expect((error as AxiosError).response?.status).toBe(404);
    expect((error as AxiosError).response?.data).toEqual({
      error: "Session not found",
    });
  });

  it("returns bytes as a blob when asked", async () => {
    const bytes = new TextEncoder().encode("abc").buffer;
    const call = vi.fn(async () => answer(200, bytes, "text/plain"));
    const api = createFrameRemoteApi(call);
    const { data } = await api.get("/file", { responseType: "blob" });
    expect(data).toBeInstanceOf(Blob);
    expect(await (data as Blob).text()).toBe("abc");
    expect(
      ((call.mock.calls[0] as unknown[])[1] as [{ responseType: string }])[0]
        .responseType,
    ).toBe("arraybuffer");
  });
});

describe("apiFor in a frame", () => {
  afterEach(() => {
    delete (window as Window & { IS_ELECTRON?: boolean }).IS_ELECTRON;
  });

  function app() {
    const api = { name: "local" };
    const remoteApi = { name: "remote" };
    const { app, dispose } = createFrameApp({
      pluginId: "session-sharing",
      role: "background",
      manifest: {
        id: "session-sharing",
        name: "Session Sharing",
        contributes: {},
      } as never,
      register: vi.fn(),
      unregister: vi.fn(),
      call: vi.fn(async () => null),
      api: api as never,
      remoteApi: remoteApi as never,
      fetch: vi.fn() as never,
      wsUrl: vi.fn() as never,
    });
    return { app, dispose, api, remoteApi };
  }

  it("reaches the linked server for remote in the desktop app", () => {
    (window as Window & { IS_ELECTRON?: boolean }).IS_ELECTRON = true;
    const { app: frame, dispose, api, remoteApi } = app();
    expect(frame.apiFor("remote")).toBe(remoteApi);
    expect(frame.apiFor("local")).toBe(api);
    expect(frame.apiFor()).toBe(api);
    dispose();
  });

  it("is api itself on the web", () => {
    const { app: frame, dispose, api } = app();
    expect(frame.apiFor("remote")).toBe(api);
    dispose();
  });
});
