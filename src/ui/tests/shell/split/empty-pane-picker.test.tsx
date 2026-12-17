import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TerminalIcon } from "@/components/icons";
import type { Host } from "@/types/ui-types";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { EmptyPanePicker } from "@/shell/split/EmptyPanePicker";
import { registerHostAction } from "@/sidebar/host-contributions";

const undo: Array<() => void> = [];
afterEach(() => {
  cleanup();
  while (undo.length) undo.pop()?.();
});

function addTools(count: number) {
  for (let i = 0; i < count; i++) {
    const off = registerHostAction({
      id: `tool-${i}`,
      titleKey: `tool ${i}`,
      icon: TerminalIcon,
      kind: i === 0 ? "connect" : "open",
      order: i,
      when: () => true,
    });
    if (typeof off === "function") undo.push(off);
  }
}

function renderPicker(onPickHost = vi.fn()) {
  const host = { id: 9, name: "Testing", ip: "10.0.0.9" } as unknown as Host;
  render(
    <EmptyPanePicker
      paneIndex={1}
      freeTabs={[]}
      hosts={[host]}
      newTabOptions={[]}
      onPickTab={vi.fn()}
      onPickHost={onPickHost}
      onOpenType={vi.fn()}
      onClosePane={vi.fn()}
    />,
  );
  return onPickHost;
}

describe("EmptyPanePicker host rows", () => {
  it("shows every tool as an icon when there are few", () => {
    addTools(4);
    renderPicker();
    expect(
      screen.getAllByRole("button", { name: /^Testing: tool/ }),
    ).toHaveLength(4);
    expect(
      screen.queryByRole("button", { name: "Testing: common.moreActions" }),
    ).toBeNull();
  });

  it("puts tools past the row's room in a More menu", async () => {
    addTools(20);
    const onPickHost = renderPicker();
    expect(
      screen.getAllByRole("button", { name: /^Testing: tool/ }),
    ).toHaveLength(5);
    await userEvent.click(
      screen.getByRole("button", { name: "Testing: common.moreActions" }),
    );
    expect(screen.getAllByRole("menuitem")).toHaveLength(15);
    await userEvent.click(screen.getByRole("menuitem", { name: "tool 19" }));
    expect(onPickHost).toHaveBeenCalledWith(
      expect.objectContaining({ id: 9 }),
      { action: expect.objectContaining({ id: "tool-19" }) },
    );
  });
});
