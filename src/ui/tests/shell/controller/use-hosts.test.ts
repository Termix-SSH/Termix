import { hostsChanged } from "@/lib/change-events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getSSHHosts: vi.fn(),
  getSSHFolders: vi.fn(async () => []),
}));
vi.mock("@/api/ssh-host-management-api", () => api);
vi.mock("@/api/credentials-api", () => api);

const events = vi.hoisted(() => ({
  handlers: new Map<string, (data: unknown) => void>(),
  status: undefined as ((up: boolean) => void) | undefined,
}));
vi.mock("@/api/user-events", () => ({
  userEventsClient: () => ({
    on: (event: string, handler: (data: unknown) => void) => {
      events.handlers.set(event, handler);
      return () => events.handlers.delete(event);
    },
    onStatus: (listener: (up: boolean) => void) => {
      events.status = listener;
      return () => {
        events.status = undefined;
      };
    },
  }),
}));

import { useHostList } from "@/shell/controller/use-hosts";

afterEach(cleanup);

function host(id: number, name: string) {
  return { id, name, ip: "10.0.0.1", port: 22, username: "root", folder: "" };
}

describe("useHostList", () => {
  it("keeps the newest reload when an older one answers last", async () => {
    let finishOld: (value: unknown[]) => void = () => {};
    api.getSSHHosts
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishOld = resolve;
        }),
      )
      .mockResolvedValueOnce([host(2, "new")]);

    const { result } = renderHook(() => useHostList());
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.list.map((h) => h.name)).toEqual(["new"]);

    await act(async () => finishOld([host(1, "old")]));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.list.map((h) => h.name)).toEqual(["new"]);
  });

  it("loads again once the event stream is back after a drop", async () => {
    api.getSSHHosts.mockResolvedValueOnce([host(1, "one")]);
    const { result, unmount } = renderHook(() => useHostList());
    await waitFor(() => expect(result.current.list).toHaveLength(1));
    const calls = api.getSSHHosts.mock.calls.length;
    act(() => events.status!(true));
    expect(api.getSSHHosts).toHaveBeenCalledTimes(calls);
    api.getSSHHosts.mockResolvedValueOnce([host(1, "one"), host(2, "two")]);
    act(() => {
      events.status!(false);
      events.status!(true);
    });
    await waitFor(() => expect(result.current.list).toHaveLength(2));
    unmount();
  });

  it("loads again when the server changed hosts by itself", async () => {
    api.getSSHHosts.mockResolvedValueOnce([host(1, "one")]);
    const { result, unmount } = renderHook(() => useHostList());
    await waitFor(() => expect(result.current.list).toHaveLength(1));
    api.getSSHHosts.mockResolvedValueOnce([host(1, "one"), host(2, "two")]);
    // Other lists load again too, and nobody gets the answer kept from before.
    const others = vi.fn();
    const off = hostsChanged.subscribe(others);
    act(() => events.handlers.get("hosts-changed")!({}));
    off();
    expect(others).toHaveBeenCalled();
    await waitFor(() => expect(result.current.list).toHaveLength(2));
    unmount();
    expect(events.handlers.size).toBe(0);
  });
});
