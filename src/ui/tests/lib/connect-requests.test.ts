import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  finishConnectRequest,
  onConnectItem,
  resetConnectRequests,
  takeConnectItem,
  useConnectRequest,
} from "@/lib/connect-requests";
import { onDeepLink, resetDeepLinks, startDeepLinks } from "@/lib/deep-links";

afterEach(() => {
  resetConnectRequests();
  resetDeepLinks();
  delete (window as { electronAPI?: unknown }).electronAPI;
});

const ssh = (host: string) => ({
  connect: { protocol: "ssh" as const, from: "link" as const, host },
});

describe("connect requests", () => {
  it("asks about one at a time, and once about the same one", () => {
    const { result } = renderHook(() => useConnectRequest());
    expect(result.current).toBeNull();
    act(() => {
      takeConnectItem(ssh("a"));
      takeConnectItem(ssh("a"));
      takeConnectItem(ssh("b"));
    });
    expect(result.current?.host).toBe("a");
    let more = false;
    act(() => {
      more = finishConnectRequest(result.current!);
    });
    expect(more).toBe(true);
    expect(result.current?.host).toBe("b");
    act(() => {
      more = finishConnectRequest(result.current!);
    });
    expect(more).toBe(false);
    expect(result.current).toBeNull();
  });

  it("stops keeping links from a page that opens them in a loop", () => {
    for (let i = 0; i < 50; i++) takeConnectItem(ssh(`h${i}`));
    const { result } = renderHook(() => useConnectRequest());
    let asked = 0;
    while (result.current) {
      asked++;
      act(() => void finishConnectRequest(result.current!));
    }
    expect(asked).toBe(10);
  });

  it("tells a late listener what came before it", () => {
    takeConnectItem(ssh("a"));
    takeConnectItem({ off: "rdp" });
    const seen = vi.fn();
    onConnectItem(seen);
    expect(seen.mock.calls.map(([item]) => item)).toEqual([
      ssh("a"),
      { off: "rdp" },
    ]);
  });

  it("ignores a protocol it does not know and other links", () => {
    expect(takeConnectItem({ url: "termix://host/1" })).toBe(false);
    expect(takeConnectItem({ connect: { protocol: "x", host: "a" } })).toBe(
      true,
    );
    const { result } = renderHook(() => useConnectRequest());
    expect(result.current).toBeNull();
  });

  it("never shows them to plugins that listen for links", async () => {
    (window as { electronAPI?: unknown }).electronAPI = {
      onDeepLink: async () => [ssh("a"), { url: "termix://x" }],
    };
    const plugin = vi.fn();
    onDeepLink(plugin);
    startDeepLinks();
    await vi.waitFor(() => expect(plugin).toHaveBeenCalled());
    expect(plugin).toHaveBeenCalledExactlyOnceWith({
      url: "termix://x",
      source: "os-scheme",
    });
  });
});
