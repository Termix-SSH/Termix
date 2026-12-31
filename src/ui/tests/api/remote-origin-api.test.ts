import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InternalAxiosRequestConfig } from "axios";

const linked = vi.hoisted(() => ({
  session: null as { serverUrl: string; token: string } | null,
}));
vi.mock("@/api/linked-server", () => ({
  getLinkedSession: async () => linked.session,
}));

import { createRemoteOriginApiInstance } from "@/api/remote-server-api";

function withAdapter() {
  const api = createRemoteOriginApiInstance("/plugin-api/tunnels");
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
    data: {},
    status: 200,
    statusText: "OK",
    headers: {},
    config,
  }));
  api.defaults.adapter = adapter;
  return { api, adapter };
}

describe("remote origin client", () => {
  beforeEach(() => {
    linked.session = null;
  });

  it("sends nothing when no server is linked", async () => {
    const { api, adapter } = withAdapter();
    await expect(api.get("/status")).rejects.toMatchObject({
      code: "NO_SERVER_CONFIGURED",
    });
    expect(adapter).not.toHaveBeenCalled();
  });

  it("asks the linked server with its token", async () => {
    linked.session = { serverUrl: "https://termix.example", token: "t1" };
    const { api, adapter } = withAdapter();
    await api.get("/status");
    const config = adapter.mock.calls[0]![0];
    expect(config.baseURL).toBe("https://termix.example/plugin-api/tunnels");
    expect(config.headers.Authorization).toBe("Bearer t1");
  });
});
