import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TunnelStatusMap } from "@/features/tunnels/api";
import type { TunnelRow } from "@/features/tunnels/tunnel-model";

const m = vi.hoisted(() => ({
  listener: undefined as ((statuses: TunnelStatusMap) => void) | undefined,
  connect: vi.fn(async () => {}),
  disconnect: vi.fn(async () => {}),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  useToast: () => ({ error: vi.fn() }),
}));
vi.mock("@/features/tunnels/api", () => ({
  subscribeTunnelStatuses: (listener: typeof m.listener) => {
    m.listener = listener;
    return () => {
      m.listener = undefined;
    };
  },
  connectTunnel: m.connect,
  disconnectTunnel: m.disconnect,
  cancelTunnel: vi.fn(),
}));
vi.mock("@/features/tunnels/host-tunnels", () => ({
  connectRequestFor: () => ({}),
}));

import { useTunnelActions } from "@/features/tunnels/use-tunnel-actions";

it("keeps the transition until the server confirms it", async () => {
  const row = {
    key: "tunnel",
    host: { id: "1" },
    index: 0,
    tunnel: {},
  } as TunnelRow;
  const { result, unmount } = renderHook(() => useTunnelActions());
  await act(async () => {
    await result.current.run(row, "start");
  });
  expect(result.current.pending.tunnel).toBe("start");
  act(() =>
    m.listener?.({ tunnel: { connected: false, status: "disconnected" } }),
  );
  expect(result.current.pending.tunnel).toBe("start");
  act(() => m.listener?.({ tunnel: { connected: true, status: "connected" } }));
  expect(result.current.pending.tunnel).toBeUndefined();
  await act(async () => {
    await result.current.run(row, "stop");
  });
  expect(result.current.pending.tunnel).toBe("stop");
  act(() => m.listener?.({ tunnel: { connected: true, status: "connected" } }));
  expect(result.current.pending.tunnel).toBe("stop");
  act(() =>
    m.listener?.({ tunnel: { connected: false, status: "disconnected" } }),
  );
  expect(result.current.pending.tunnel).toBeUndefined();
  unmount();
});
