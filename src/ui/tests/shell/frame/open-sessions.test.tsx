import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { Tab } from "@/types/ui-types";

const m = vi.hoisted(() => ({
  close: vi.fn(),
  setActive: vi.fn(),
  list: [{ id: "t1", type: "local-terminal", label: "Local shell" }],
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    tabs: {
      list: m.list,
      activeId: "t1",
      close: m.close,
      setActive: m.setActive,
    },
  })),
}));
vi.mock("@/shell/frame/TabMenu", () => ({ TabMenuItems: () => null }));

import { OpenSessions } from "@/shell/frame/OpenSessions";
import { setLayout } from "@/shell/layout/use-layout";
import { registerTabCloseGuard } from "@/shell/tab-close-guards";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  act(() => setLayout({ tabCloseButton: true }));
});

const sessions = m.list as Tab[];
const row = () =>
  screen.queryByTitle("Local shell")?.closest("[aria-keyshortcuts]") ??
  screen.getByRole("button", { name: /Local shell/ });
const middleClick = () =>
  fireEvent(row(), new MouseEvent("auxclick", { bubbles: true, button: 1 }));

describe("OpenSessions", () => {
  it.each([false, true])(
    "closes with a middle click (compact %s)",
    (compact) => {
      render(<OpenSessions sessions={sessions} compact={compact} />);
      middleClick();
      fireEvent.keyDown(row(), { key: "Delete" });
      expect(m.close.mock.calls).toEqual([["t1"], ["t1"]]);
      expect(m.setActive).not.toHaveBeenCalled();
    },
  );

  it("leaves out the close button when Layout turns it off", () => {
    act(() => setLayout({ tabCloseButton: false }));
    render(<OpenSessions sessions={sessions} />);
    expect(screen.queryByRole("button", { name: "nav.close" })).toBeNull();
    middleClick();
    expect(m.close).toHaveBeenCalledWith("t1");
  });

  it("goes to the page first when the tab will ask", () => {
    const stop = registerTabCloseGuard("t1", async () => true);
    const onNavigate = vi.fn();
    render(<OpenSessions sessions={sessions} onNavigate={onNavigate} />);
    middleClick();
    expect(onNavigate).toHaveBeenCalled();
    stop();
  });
});
