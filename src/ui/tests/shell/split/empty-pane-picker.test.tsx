import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TerminalIcon } from "@/components/icons";
import type { Host } from "@/types/ui-types";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { EmptyPanePicker } from "@/shell/split/EmptyPanePicker";
import { registerHostAction } from "@/registry/host-contributions";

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

  it("shows four tools on the row and every tool in its menu", async () => {
    addTools(20);
    const onPickHost = renderPicker();
    expect(
      screen.getAllByRole("button", { name: /^Testing: tool/ }),
    ).toHaveLength(4);
    await userEvent.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    expect(screen.getAllByRole("menuitem")).toHaveLength(20);
    await userEvent.click(screen.getByRole("menuitem", { name: "tool 19" }));
    expect(onPickHost).toHaveBeenCalledWith(
      expect.objectContaining({ id: 9 }),
      { action: expect.objectContaining({ id: "tool-19" }) },
    );
  });

  it("puts an icon on every part and lists hosts by name", async () => {
    addTools(2);
    const host = (id: number, name: string) =>
      ({ id, name, ip: `10.0.0.${id}` }) as unknown as Host;
    const onPickTab = vi.fn();
    const onOpenType = vi.fn();
    const onClosePane = vi.fn();
    const { container } = render(
      <EmptyPanePicker
        freeTabs={[
          {
            id: "t1",
            instanceId: "t1",
            type: "terminal",
            label: "web",
            openedAt: 0,
          } as never,
        ]}
        hosts={[host(2, "zeta"), host(1, "alpha")]}
        newTabOptions={[{ type: "notes", label: "Notes" }]}
        onPickTab={onPickTab}
        onPickHost={vi.fn()}
        onOpenType={onOpenType}
        onClosePane={onClosePane}
      />,
    );
    // Each section header, tab row, new button and host row has an icon.
    for (const head of container.querySelectorAll("[data-slot=card-header]"))
      expect(head.querySelector("svg")).toBeTruthy();
    for (const row of container.querySelectorAll("[data-slot=list-row]"))
      expect(row.querySelector("svg")).toBeTruthy();
    // Lists sit in their card's box, not a second one.
    for (const list of container.querySelectorAll("[data-slot=list]"))
      expect(list.getAttribute("data-bare")).toBe("true");
    const names = Array.from(
      container.querySelectorAll(
        "[aria-label='splitScreen.hosts'] [data-slot=list-row]",
      ),
    ).map((row) => row.textContent);
    expect(names[0]).toContain("alpha");
    expect(names[1]).toContain("zeta");

    await userEvent.click(screen.getByText("web"));
    expect(onPickTab).toHaveBeenCalledWith("t1");
    const notes = screen.getByRole("button", { name: "Notes" });
    expect(notes.querySelector("svg")).toBeTruthy();
    await userEvent.click(notes);
    expect(onOpenType).toHaveBeenCalledWith("notes");
    await userEvent.click(
      screen.getByRole("button", { name: "splitScreen.closePane" }),
    );
    expect(onClosePane).toHaveBeenCalled();
  });

  it("narrows hosts with the search box", async () => {
    addTools(1);
    render(
      <EmptyPanePicker
        freeTabs={[]}
        hosts={[
          { id: 1, name: "alpha", ip: "10.0.0.1" } as unknown as Host,
          { id: 2, name: "beta", ip: "10.0.0.2" } as unknown as Host,
        ]}
        newTabOptions={[]}
        onPickTab={vi.fn()}
        onPickHost={vi.fn()}
        onOpenType={vi.fn()}
        onClosePane={vi.fn()}
      />,
    );
    expect(screen.getByText("splitScreen.noOpenTabs")).toBeTruthy();
    await userEvent.type(
      screen.getByRole("searchbox", { name: "splitScreen.searchHosts" }),
      "10.0.0.2",
    );
    expect(screen.queryByText("alpha")).toBeNull();
    expect(screen.getByText("beta")).toBeTruthy();
    await userEvent.clear(
      screen.getByRole("searchbox", { name: "splitScreen.searchHosts" }),
    );
    await userEvent.type(
      screen.getByRole("searchbox", { name: "splitScreen.searchHosts" }),
      "nothing",
    );
    expect(screen.getByText("splitScreen.noHosts")).toBeTruthy();
  });
});
