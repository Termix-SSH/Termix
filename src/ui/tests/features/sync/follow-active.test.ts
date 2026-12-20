import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followActiveAccount } from "@/features/sync/follow-active";

const accounts = (active: string) => ({
  accounts: [
    { id: "a", active: active === "a" },
    { id: "b", active: active === "b" },
  ],
  current: "a",
});

function api(active: string) {
  return {
    get: vi.fn(async () => ({ data: accounts(active) })),
    post: vi.fn(async () => ({ data: { token: "token-b" } })),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  };
}

let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  (window as { electronAPI?: unknown }).electronAPI = {};
  reload = vi.fn();
  vi.spyOn(window, "location", "get").mockReturnValue({
    ...window.location,
    reload,
  } as Location);
});

afterEach(() => {
  delete (window as { electronAPI?: unknown }).electronAPI;
  vi.restoreAllMocks();
});

describe("followActiveAccount", () => {
  it("signs in as the active account when the window holds another", async () => {
    const client = api("b");
    await followActiveAccount(client as never);
    expect(client.post).toHaveBeenCalledWith("/accounts/switch", {
      userId: "b",
    });
    expect(localStorage.getItem("jwt")).toBe("token-b");
    expect(reload).toHaveBeenCalled();
  });

  it("does nothing when the window already holds the active account", async () => {
    const client = api("a");
    await followActiveAccount(client as never);
    expect(client.post).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("checks only once per window", async () => {
    const client = api("b");
    await followActiveAccount(client as never);
    await followActiveAccount(client as never);
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it("does nothing outside the desktop app", async () => {
    delete (window as { electronAPI?: unknown }).electronAPI;
    const client = api("b");
    await followActiveAccount(client as never);
    expect(client.get).not.toHaveBeenCalled();
  });
});
