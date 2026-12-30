import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getMyPermissions: vi.fn() }));
vi.mock("@/api/rbac-api", () => api);

import { resetPermissionsCache, usePermissions } from "@/hooks/use-permissions";

afterEach(() => {
  resetPermissionsCache();
  vi.clearAllMocks();
});

describe("a failed permission lookup", () => {
  it("denies for now, asks again and updates everyone", async () => {
    api.getMyPermissions.mockRejectedValueOnce(new Error("offline"));
    const first = renderHook(() => usePermissions());
    await waitFor(() => expect(first.result.current.loaded).toBe(true));
    expect(first.result.current.isAdmin).toBe(false);

    api.getMyPermissions.mockResolvedValue({ permissions: [], isAdmin: true });
    renderHook(() => usePermissions());
    await waitFor(() => expect(first.result.current.isAdmin).toBe(true));
    expect(api.getMyPermissions).toHaveBeenCalledTimes(2);
  });
});
