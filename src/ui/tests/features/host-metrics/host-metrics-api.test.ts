import { describe, expect, it, vi } from "vitest";
import { createHostMetricsApi } from "@/features/host-metrics/host-metrics-api";

function client() {
  return {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  };
}

const notFound = () =>
  Object.assign(new Error("Not found"), { response: { status: 404 } });

describe("host metrics api", () => {
  it("uses personal layout-template routes and sends only selected host ids", async () => {
    const api = client();
    const template = { id: 3, name: "Web", layout: { slots: [], columns: 3 } };
    api.get.mockResolvedValueOnce({ data: { templates: [template] } });
    expect(await createHostMetricsApi(api).getLayoutTemplates()).toEqual([
      template,
    ]);
    expect(api.get).toHaveBeenLastCalledWith("/host-metrics/layout-templates");
    api.get.mockResolvedValueOnce({
      data: { hosts: [{ id: 7, name: "Host", folder: null }] },
    });
    expect(
      await createHostMetricsApi(api).getLayoutTemplateHosts(),
    ).toHaveLength(1);
    expect(api.get).toHaveBeenLastCalledWith(
      "/host-metrics/layout-templates/hosts",
    );
    api.post.mockResolvedValueOnce({ data: template });
    const body = { name: "Web", layout: { slots: [], columns: 3 } };
    expect(await createHostMetricsApi(api).createLayoutTemplate(body)).toEqual(
      template,
    );
    expect(api.post).toHaveBeenLastCalledWith(
      "/host-metrics/layout-templates",
      body,
    );
    api.post.mockResolvedValueOnce({
      data: { results: [{ hostId: 7, applied: true }] },
    });
    expect(await createHostMetricsApi(api).applyLayoutTemplate(3, [7])).toEqual(
      [{ hostId: 7, applied: true }],
    );
    expect(api.post).toHaveBeenLastCalledWith(
      "/host-metrics/layout-templates/3/apply",
      { hostIds: [7] },
    );
    api.delete.mockResolvedValue({ data: { success: true } });
    await createHostMetricsApi(api).deleteLayoutTemplate(3);
    expect(api.delete).toHaveBeenCalledWith("/host-metrics/layout-templates/3");
  });
  it("answers null while a host has no sample", async () => {
    const api = client();
    api.get.mockRejectedValue(notFound());
    await expect(createHostMetricsApi(api).getMetrics(7)).resolves.toBeNull();
    expect(api.get).toHaveBeenCalledWith("/metrics/7");
  });

  it("reports a swept viewer instead of throwing", async () => {
    const api = client();
    api.post.mockRejectedValueOnce(notFound());
    await expect(
      createHostMetricsApi(api).heartbeat("expired-viewer"),
    ).resolves.toBe(false);
    expect(api.post).toHaveBeenCalledWith("/metrics/heartbeat", {
      viewerSessionId: "expired-viewer",
    });

    api.post.mockResolvedValueOnce({ data: { success: true } });
    await expect(createHostMetricsApi(api).heartbeat("live")).resolves.toBe(
      true,
    );
  });

  it("carries the server's connection logs on a failed start", async () => {
    const api = client();
    api.post.mockRejectedValue(
      Object.assign(new Error("boom"), {
        response: {
          status: 500,
          data: { error: "No route", connectionLogs: [{ message: "x" }] },
        },
      }),
    );
    await expect(
      createHostMetricsApi(api).startMetrics(7),
    ).rejects.toMatchObject({
      message: "No route",
      connectionLogs: [{ message: "x" }],
    });
  });

  it("puts the host id between a manager and its action", async () => {
    const api = client();
    api.post.mockResolvedValue({ data: { success: true } });
    await createHostMetricsApi(api).managerPost(7, "health", { a: 1 }, "run");
    expect(api.post).toHaveBeenCalledWith(
      "/host-metrics/managers/health/7/run",
      { a: 1 },
    );
  });
});
