import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getMyPermissions: vi.fn() }));
vi.mock("@/api/rbac-api", () => api);

import {
  notifyPermissionsChanged,
  resetPermissionsCache,
  usePermissions,
} from "@/hooks/use-permissions";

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

describe("grants that change while a lookup runs", () => {
  it("ends with the newer answer", async () => {
    let answerOld: (value: unknown) => void = () => {};
    api.getMyPermissions.mockImplementationOnce(
      () => new Promise((resolve) => (answerOld = resolve)),
    );
    const { result } = renderHook(() => usePermissions());
    await waitFor(() => expect(api.getMyPermissions).toHaveBeenCalled());

    api.getMyPermissions.mockResolvedValue({ permissions: [], isAdmin: false });
    notifyPermissionsChanged();
    answerOld({ permissions: [], isAdmin: true });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    await new Promise((done) => setTimeout(done, 20));
    expect(result.current.isAdmin).toBe(false);
  });
});
