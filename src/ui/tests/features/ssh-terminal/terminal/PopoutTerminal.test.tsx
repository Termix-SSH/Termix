import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SSHHost } from "@/types";

const m = vi.hoisted(() => ({
  terminal: vi.fn(),
  main: false,
  end: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/popout", () => ({
  hasMainWindow: () => m.main,
  endPopout: m.end,
}));
vi.mock("@/features/ssh-terminal/terminal/Terminal", () => ({
  Terminal: (props: unknown) => {
    m.terminal(props);
    return null;
  },
}));

import { PopoutTerminal } from "@/features/ssh-terminal/terminal/PopoutTerminal";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  m.main = false;
});

const host = { id: 7, name: "web-01" } as unknown as SSHHost;
const show = () =>
  render(<PopoutTerminal host={host} sessionId="s-1" instanceId="i-1" />);

describe("moved terminal", () => {
  it("attaches to the session it was given", () => {
    show();
    const props = m.terminal.mock.calls[0][0];
    expect(props.hostConfig).toMatchObject({
      id: 7,
      instanceId: "i-1",
      restoredSessionId: "s-1",
    });
    expect(props.onClose).toBe(m.end);
    expect(document.title).toBe("web-01 | Termix");
    expect(screen.queryByText("nav.moveBack")).toBeNull();
  });

  it("closes itself to move back", () => {
    m.main = true;
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    show();
    fireEvent.click(screen.getByText("nav.moveBack"));
    expect(close).toHaveBeenCalled();
  });
});
