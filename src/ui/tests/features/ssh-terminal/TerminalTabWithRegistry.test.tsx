import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect, type ReactNode, type Ref } from "react";
import type { TabProps } from "@/app-api";

const fakeHandle = vi.hoisted(() => ({ sendInput: vi.fn(), paste: vi.fn() }));

vi.mock("../../../features/ssh-terminal/terminal/Terminal", () => ({
  Terminal: ({ ref }: { ref?: Ref<unknown> }) => {
    useEffect(() => {
      if (typeof ref === "function") ref(fakeHandle);
      else if (ref) (ref as { current: unknown }).current = fakeHandle;
    }, [ref]);
    return null;
  },
}));

vi.mock(
  "../../../features/ssh-terminal/terminal/command-history/CommandHistoryContext",
  () => ({
    CommandHistoryProvider: ({ children }: { children: ReactNode }) => (
      <>{children}</>
    ),
  }),
);

vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));
vi.mock("@/components/loading-state", () => ({
  LoadingState: () => null,
}));

import { TerminalTabWithRegistry } from "../../../features/ssh-terminal/TerminalTabWithRegistry";
import {
  listSessions,
  sendToActive,
} from "../../../features/ssh-terminal/session-registry";

afterEach(() => cleanup());

describe("TerminalTabWithRegistry", () => {
  it("registers the session when core passes a callback ref", async () => {
    const handleRef = vi.fn();
    const props = {
      tab: { id: "t1", instanceId: "i1", type: "terminal", label: "web-01" },
      host: { id: "1", name: "web-01", ip: "10.0.0.1", port: 22 },
      sshHost: { id: 1 },
      label: "web-01",
      isVisible: true,
      isFocusedPane: true,
      handleRef,
      shell: { closeTab: vi.fn(), renameTab: vi.fn(), openTab: vi.fn() },
    } as unknown as TabProps;
    render(<TerminalTabWithRegistry {...props} />);

    await waitFor(() =>
      expect(listSessions().map((s) => s.id)).toEqual(["t1"]),
    );
    expect(handleRef).toHaveBeenCalledWith(fakeHandle);
    expect(sendToActive("ls", { run: true })).toBe(true);
    expect(fakeHandle.sendInput).toHaveBeenCalledWith("ls\r");

    cleanup();
    expect(listSessions()).toEqual([]);
  });
});
