import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TabProps } from "@/app-api";
import type { TerminalLink } from "@/types/ssh-terminal/terminal-link";
import type { SerialDeviceEvents } from "@/features/serial/device";
import { DEFAULT_LINE_SETTINGS } from "@/types/serial/settings";

const mocks = vi.hoisted(() => ({ terminal: vi.fn(), toast: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: mocks.toast } }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/plugin-host/component-registry", () => ({
  PluginComponent: (props: Record<string, unknown>) => {
    mocks.terminal(props);
    return null;
  },
}));

import { SerialTab } from "@/features/serial/SerialTab";
import { readRemembered } from "@/features/serial/settings";
import { setToolStatusOutlet } from "@/shell/frame/tool-status-outlet";

const port = { write: vi.fn(), sendBreak: vi.fn(), close: vi.fn() };
let device: SerialDeviceEvents;
const closeTab = vi.fn();

function mount() {
  const outlet = document.createElement("div");
  document.body.append(outlet);
  setToolStatusOutlet("s1", outlet);
  const props = {
    tab: {
      id: "s1",
      type: "serial",
      label: "COM3",
      data: {
        line: DEFAULT_LINE_SETTINGS,
        device: {
          name: "COM3",
          open: (_line: unknown, events: SerialDeviceEvents) => {
            device = events;
            return port;
          },
        },
      },
    },
    label: "COM3",
    isVisible: true,
    isFocusedPane: true,
    handleRef: vi.fn(),
    shell: { closeTab },
  } as unknown as TabProps;
  render(<SerialTab {...props} />);
  const shown = () => mocks.terminal.mock.lastCall![0];
  const link: TerminalLink = shown().link;
  const events = {
    onOpen: vi.fn(),
    onData: vi.fn(),
    onRecording: vi.fn(),
    onClose: vi.fn(),
  };
  return { shown, events, line: link.open(events, { cols: 80, rows: 24 }) };
}

const sent = () =>
  port.write.mock.calls.map(([bytes]) => new TextDecoder().decode(bytes));

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  setToolStatusOutlet("s1", null);
  document.body.replaceChildren();
});

describe("a serial tab", () => {
  it("runs in the built-in terminal, not one of its own", () => {
    const { shown } = mount();
    expect(shown()).toMatchObject({
      id: "terminal.link",
      name: "COM3",
      tabId: "s1",
      label: "COM3",
      isVisible: true,
    });
    shown().onClose();
    expect(closeTab).toHaveBeenCalledWith("s1");
  });

  it("changes line ending and local echo while it runs, and keeps them", async () => {
    const { line, events } = mount();
    line.write("a\r");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "9600 8N1" }));
    await user.click(
      screen.getByRole("menuitemradio", { name: "lineEnding.crlf" }),
    );
    await user.click(screen.getByRole("button", { name: "9600 8N1" }));
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "localEcho" }),
    );
    line.write("b\r");
    expect(sent()).toEqual(["a\r", "b\r\n"]);
    expect(events.onData.mock.calls).toEqual([["b\r\n"]]);
    expect(readRemembered()).toMatchObject({
      lineEnding: "crlf",
      localEcho: true,
    });
  });

  it("sends a break from the line menu and shows a failed one", async () => {
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "9600 8N1" }));
    await user.click(screen.getByRole("menuitem", { name: "sendBreak" }));
    expect(port.sendBreak).toHaveBeenCalledTimes(1);
    act(() => device.onWarning("breakFailed"));
    expect(mocks.toast).toHaveBeenCalledWith("errors.breakFailed", {
      id: "serial-s1",
    });
  });
});
