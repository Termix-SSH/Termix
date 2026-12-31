import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.hoisted(() =>
  vi.fn(async (_url: string, body: { ids: string[] }) => ({
    data: {
      tokens: Object.fromEntries(
        body.ids
          .filter((id) => id !== "gone")
          .map((id) => [id, { token: `t-${id}`, expiresIn: 300 }]),
      ),
    },
  })),
);

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/client")>()),
  authApi: { post },
}));

vi.mock("@/api/linked-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/linked-server")>()),
  getLinkedSession: async () => ({
    serverUrl: "https://linked.example",
    token: "session-on-linked",
  }),
}));

import {
  REMOTE_TOKEN_TIMEOUT_MS,
  dropFrameToken,
  frameToken,
  remoteFrameSocket,
} from "@/plugin-host/frames/frame-token";

beforeEach(() => {
  post.mockClear();
  dropFrameToken();
});

describe("frameToken", () => {
  it("asks once for every plugin that needs a token at the same moment", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `plugin-${i}`);
    const got = await Promise.all(ids.map((id) => frameToken(id)));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("/plugins/frame-tokens", { ids });
    expect(got[5].value).toBe("t-plugin-5");
  });

  it("keeps a token until it is close to running out", async () => {
    await frameToken("alerts");
    await frameToken("alerts");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("keeps no token that was asked for before the login ended", async () => {
    const before = frameToken("alerts");
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    dropFrameToken();
    await before;
    await frameToken("alerts");
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("fails only the plugin the server had no token for", async () => {
    const [ok, gone] = await Promise.allSettled([
      frameToken("alerts"),
      frameToken("gone"),
    ]);
    expect(ok.status).toBe("fulfilled");
    expect(gone.status).toBe("rejected");
  });

  it("fails every waiting plugin when the request fails, and asks again later", async () => {
    post.mockRejectedValueOnce(new Error("429"));
    await expect(frameToken("alerts")).rejects.toThrow("429");
    await expect(frameToken("alerts")).resolves.toMatchObject({
      value: "t-alerts",
    });
  });
});

describe("remoteFrameSocket", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives up on a linked server that stalls, before or after it answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("electronAPI", { isElectron: true });
    const neverAnswers = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const neverSendsBody = vi.fn(async () => ({
      ok: true,
      json: () => new Promise(() => {}),
    }));

    for (const fetchMock of [neverAnswers, neverSendsBody]) {
      vi.stubGlobal("fetch", fetchMock);
      const pending = remoteFrameSocket("docker", "/terminal");
      let settled = false;
      void pending.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(REMOTE_TOKEN_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });
});
