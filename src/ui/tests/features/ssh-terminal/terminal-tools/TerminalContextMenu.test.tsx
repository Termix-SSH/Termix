import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolsIcon } from "@/components/icons";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { TerminalContextMenu } from "@/features/ssh-terminal/terminal-tools/TerminalContextMenu";

afterEach(cleanup);

const actions = {
  onCopy: vi.fn(),
  onPaste: vi.fn(),
  onSelectAll: vi.fn(),
} as never as Parameters<typeof TerminalContextMenu>[0]["actions"];

describe("the terminal's right click menu", () => {
  it("can record where there is no tools menu", async () => {
    const run = vi.fn();
    render(
      <TerminalContextMenu
        at={{ x: 1, y: 1 }}
        onClose={() => {}}
        actions={{
          ...actions,
          record: { icon: ToolsIcon, label: "record it", run },
        }}
      />,
    );
    const item = await screen.findByRole("menuitem", { name: "record it" });
    expect(item.querySelector("svg")).toBeTruthy();
    fireEvent.click(item);
    expect(run).toHaveBeenCalled();
  });

  it("has no such item otherwise, and nothing while it is closed", async () => {
    const { rerender } = render(
      <TerminalContextMenu at={null} onClose={() => {}} actions={actions} />,
    );
    expect(screen.queryByRole("menu")).toBeNull();
    rerender(
      <TerminalContextMenu
        at={{ x: 1, y: 1 }}
        onClose={() => {}}
        actions={actions}
      />,
    );
    expect(await screen.findByRole("menu")).toBeTruthy();
    expect(screen.queryByText("record it")).toBeNull();
  });
});
