import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  fetch: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/lib/plugin-transport", () => ({
  pluginFetch: m.fetch,
  createPluginApi: () => ({ get: m.get, post: m.post }),
}));

import {
  checkAuditLog,
  exportAuditLog,
  getForwardingStatus,
  getLastAuditCheck,
  testForwarding,
} from "@/api/audit-tools-api";

beforeEach(() => vi.resetAllMocks());

it("exports with the filters that are set", async () => {
  m.fetch.mockResolvedValue(
    new Response("a,b\n", {
      headers: { "Content-Disposition": 'attachment; filename="log.csv"' },
    }),
  );
  const { name, file } = await exportAuditLog("csv", {
    action: "login",
    success: false,
    userId: undefined,
    startDate: "2026-12-01T06:00:00.000Z",
  });
  expect(m.fetch).toHaveBeenCalledWith(
    "audit-tools",
    "/export?format=csv&action=login&success=false&startDate=2026-12-01T06%3A00%3A00.000Z",
  );
  expect(name).toBe("log.csv");
  expect(file.size).toBe(4);
});

it("names the file itself when the server does not, and throws on an error", async () => {
  m.fetch.mockResolvedValueOnce(new Response(""));
  expect((await exportAuditLog("ndjson", {})).name).toBe("termix-audit.ndjson");
  m.fetch.mockResolvedValueOnce(new Response("{}", { status: 500 }));
  await expect(exportAuditLog("csv", {})).rejects.toThrow("500");
});

it("reads checks and the forwarding status", async () => {
  m.get.mockResolvedValueOnce({ data: { result: null } });
  expect(await getLastAuditCheck()).toBeNull();
  m.post.mockResolvedValueOnce({ data: { result: { ok: true } } });
  expect(await checkAuditLog()).toEqual({ ok: true });
  m.get.mockResolvedValueOnce({ data: { state: "off" } });
  expect(await getForwardingStatus()).toEqual({ state: "off" });
});

it("turns refused fields of a test into an answer", async () => {
  const values = { url: "x", allowPrivate: false };
  m.post.mockResolvedValueOnce({ data: { ok: true } });
  expect(await testForwarding(values)).toEqual({ ok: true });
  m.post.mockRejectedValueOnce({
    response: { data: { fields: { url: "bad" } } },
  });
  expect(await testForwarding(values)).toEqual({
    ok: false,
    fields: { url: "bad" },
  });
  m.post.mockRejectedValueOnce(new Error("down"));
  await expect(testForwarding(values)).rejects.toThrow("down");
});
