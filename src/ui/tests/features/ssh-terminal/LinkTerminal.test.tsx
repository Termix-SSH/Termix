import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect, type ReactNode, type Ref } from "react";

const fake = vi.hoisted(() => ({
  handle: { sendInput: vi.fn(), paste: vi.fn(), isConnected: () => true },
  props: vi.fn(),
}));

vi.mock("../../../features/ssh-terminal/terminal/Terminal", () => ({
  Terminal: ({ ref, ...props }: { ref?: Ref<unknown> }) => {
    fake.props(props);
    useEffect(() => {
      if (typeof ref === "function") ref(fake.handle);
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

import { LinkTerminal } from "../../../features/ssh-terminal/LinkTerminal";
import {
  getSessionInfo,
  sendToActive,
} from "../../../features/ssh-terminal/session-registry";

afterEach(() => cleanup());

describe("LinkTerminal", () => {
  it("is the same terminal, with the link and no host behind it", async () => {
    const link = { detail: "9600 8N1", open: vi.fn() };
    const onClose = vi.fn();
    render(
      <LinkTerminal
        link={link}
        name="COM3"
        tabId="serial-1"
        label="COM3"
        isVisible
        isFocusedPane
        inSplit
        onClose={onClose}
      />,
    );
    await waitFor(() =>
      expect(getSessionInfo("serial-1")).toMatchObject({
        hostId: null,
        hostName: "COM3",
        label: "COM3",
        connected: true,
        visible: true,
      }),
    );
    expect(fake.props).toHaveBeenLastCalledWith(
      expect.objectContaining({
        link,
        onClose,
        sessionTabId: "serial-1",
        splitScreen: true,
        hostConfig: expect.objectContaining({
          name: "COM3",
          enableCommandHistory: false,
        }),
      }),
    );
    expect(sendToActive("show ver", { run: true })).toBe(true);
    expect(fake.handle.sendInput).toHaveBeenCalledWith("show ver\r");
    cleanup();
    expect(getSessionInfo("serial-1")).toBeNull();
  });
});
