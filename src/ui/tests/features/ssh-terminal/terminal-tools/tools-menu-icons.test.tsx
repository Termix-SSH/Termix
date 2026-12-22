import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToolsIcon } from "@/components/icons";

const sessions = vi.hoisted(() => [
  { id: "tab-1", hostName: "web-1", ip: "10.0.0.5" },
]);
const zoom = vi.hoisted(() => ({ label: "zoom in" }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock(
  "../../../../features/ssh-terminal/session-registry",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    subscribeSessions: () => () => {},
    sessionsSnapshot: () => sessions,
    getSessionHandle: () => ({
      extraTools: () => [
        {
          key: "zoomIn",
          group: "session",
          label: zoom.label,
          icon: ToolsIcon,
          run: () => {},
        },
      ],
    }),
  }),
);

import { TabBarToolsButton } from "../../../../features/ssh-terminal/terminal-tools/TabBarToolsButton";

afterEach(cleanup);

function rows(menu: HTMLElement) {
  return [...menu.querySelectorAll(":scope > [role=menuitem]")].map((item) => ({
    label: item.textContent?.trim(),
    icon: !!item.querySelector("svg"),
  }));
}

describe("terminal Tools menu", () => {
  it("puts an icon on every row, and none in Send key", async () => {
    render(
      <TabBarToolsButton
        targetTab={{ id: "tab-1" }}
        onSplit={() => {}}
        lists={[{ id: "history", label: "History", open: () => {} }]}
      />,
    );
    const button = screen.getByRole("button", {
      name: "terminalToolbar.tools",
    });
    fireEvent.pointerDown(button, { button: 0, ctrlKey: false });
    const menu = await screen.findByRole("menu");
    const main = rows(menu);
    expect(main.length).toBeGreaterThan(10);
    expect(main.filter((row) => !row.icon)).toEqual([]);

    fireEvent.keyDown(
      screen.getByRole("menuitem", { name: "terminalTools.keys.title" }),
      { key: "ArrowRight" },
    );
    const menus = await screen.findAllByRole("menu");
    const keys = rows(menus[menus.length - 1]);
    expect(keys.map((row) => row.label)).toContain("Ctrl+C");
    expect(keys.filter((row) => row.icon)).toEqual([]);
  });

  it("shows what the session can do when it opens, not before", async () => {
    render(
      <TabBarToolsButton targetTab={{ id: "tab-1" }} onSplit={() => {}} />,
    );
    zoom.label = "added later";
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "terminalToolbar.tools" }),
      { button: 0, ctrlKey: false },
    );
    expect(
      await screen.findByRole("menuitem", { name: "added later" }),
    ).toBeTruthy();
  });
});
