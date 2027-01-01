import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  user: vi.fn(async () => ({ is_admin: true })),
  sessions: vi.fn(async () => [{}, {}]),
  uptime: vi.fn(async () => ({ formatted: "1d" })),
  credentials: vi.fn(async () => [{}]),
}));
vi.mock("@/api/auth-api", async (original) => ({
  ...(await original<object>()),
  getUserInfo: api.user,
}));
vi.mock("@/api/open-tabs-api", async (original) => ({
  ...(await original<object>()),
  getActiveSessions: api.sessions,
}));
vi.mock("@/api/dashboard-api", async (original) => ({
  ...(await original<object>()),
  getUptime: api.uptime,
  getRecentActivity: async () => [],
}));
vi.mock("@/api/system-status-api", async (original) => ({
  ...(await original<object>()),
  getVersionInfo: async () => ({ localVersion: "27.1.0" }),
  getDatabaseHealth: async () => ({ status: "ok" }),
}));
vi.mock("@/api/credentials-api", async (original) => ({
  ...(await original<object>()),
  getCredentials: api.credentials,
}));
vi.mock("@/lib/server-status", async (original) => ({
  ...(await original<object>()),
  useServerStatus: () => ({ statuses: {}, getStatus: () => "online" }),
}));

import { useDashboardData } from "@/dashboard/dashboard-data";
import { credentialsChanged } from "@/lib/change-events";
import { setShellHosts } from "@/registry/shell-bridge";
import type { Host } from "@/types/ui-types";

beforeEach(() => {
  setShellHosts([], false);
  vi.clearAllMocks();
});

it("shows the hosts the sidebar has, with their live status", async () => {
  const { result } = renderHook(() => useDashboardData(true));
  expect(result.current.loaded.hosts).toBe(false);
  act(() => setShellHosts([{ id: "1", name: "web" } as Host], true));
  expect(result.current.loaded.hosts).toBe(true);
  expect(result.current.hosts).toMatchObject([
    { id: "1", name: "web", online: true },
  ]);
  await waitFor(() => expect(result.current.loaded.fleet).toBe(true));
  expect(result.current.server.activeTerminals).toBe(2);
  expect(result.current.credentialCount).toBe(1);
});

it("counts the credentials again when a sync brought some", async () => {
  const { result } = renderHook(() => useDashboardData(true));
  await waitFor(() => expect(result.current.credentialCount).toBe(1));
  api.credentials.mockResolvedValueOnce([{}, {}, {}]);
  act(() => credentialsChanged.notify());
  await waitFor(() => expect(result.current.credentialCount).toBe(3));
});

it("asks for nothing while hidden, and again when it comes back", async () => {
  const { rerender, result } = renderHook(
    ({ visible }) => useDashboardData(visible),
    { initialProps: { visible: false } },
  );
  expect(api.user).not.toHaveBeenCalled();
  rerender({ visible: true });
  await waitFor(() => expect(result.current.loaded.fleet).toBe(true));
  expect(api.user).toHaveBeenCalledTimes(1);
  rerender({ visible: false });
  expect(api.uptime).toHaveBeenCalledTimes(1);
  expect(result.current.server.uptime).toBe("1d");
  rerender({ visible: true });
  await waitFor(() => expect(api.uptime).toHaveBeenCalledTimes(2));
});
