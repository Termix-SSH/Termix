import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  frontendIsolation: "page",
  setActive: vi.fn(),
  reveal: null as ((id: string) => void) | null,
}));

vi.mock("@/registry/plugin-store", () => ({
  usePluginStore: () => ({
    records: new Map([
      ["one", { summary: { frontendIsolation: shell.frontendIsolation } }],
    ]),
  }),
}));
vi.mock("@/shell/controller/shell-context", async () => ({
  ...(await import("../../shell/mock-shell")).mockShellContext(() => ({
    tabs: {
      list: [{ id: "t1", instanceId: "i1" }],
      setActive: shell.setActive,
    },
  })),
}));
vi.mock("@/features/ssh-terminal/session-registry", () => ({
  setTerminalReveal: (next: ((id: string) => void) | null) => {
    shell.reveal = next;
  },
}));
vi.mock("@/plugin-host/frames/FrameStateSync", () => ({
  FrameStateSync: () => <div>frame state</div>,
}));

import { FrameState } from "@/plugin-host/frames/FrameState";

afterEach(() => {
  cleanup();
  shell.frontendIsolation = "page";
  shell.setActive.mockClear();
});

describe("FrameState", () => {
  it("shares the shell's state once a plugin runs in frames", async () => {
    const { rerender } = render(<FrameState />);
    await act(async () => {});
    expect(screen.queryByText("frame state")).toBeNull();
    shell.frontendIsolation = "frame";
    rerender(<FrameState />);
    expect(await screen.findByText("frame state")).toBeTruthy();
  });

  it("shows a terminal's tab after text was sent to it, with no plugin on", () => {
    const { unmount } = render(<FrameState />);
    shell.reveal?.("t1");
    expect(shell.setActive).toHaveBeenCalledWith("t1");
    // A terminal inside a widget has no tab of its own.
    shell.setActive.mockClear();
    shell.reveal?.("widget-terminal");
    expect(shell.setActive).not.toHaveBeenCalled();
    unmount();
    expect(shell.reveal).toBeNull();
  });
});
