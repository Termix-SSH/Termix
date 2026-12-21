import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LayoutPreview, type PreviewLayout } from "@/components/layout-preview";

const A: PreviewLayout = {
  sidebarSide: "left",
  tabBar: "off",
  toolRow: "top",
  bottomBar: "always",
};

function draw(layout: Partial<PreviewLayout>) {
  const { getByRole } = render(
    <LayoutPreview layout={{ ...A, ...layout }} label="Preview" />,
  );
  const box = getByRole("img", { name: "Preview" });
  return {
    box,
    part: (name: string) => box.querySelector(`[data-part=${name}]`),
  };
}

describe("LayoutPreview", () => {
  it("draws layout A: sidebar left, no tabs, tool row on top, bottom bar", () => {
    const { part } = draw({});
    expect(part("tab-bar")).toBeNull();
    expect(part("bottom-bar")).toBeTruthy();
    expect(part("jobs-indicator")).toBeNull();
    expect(part("sidebar")?.className).toContain("line-r");
    expect(part("sidebar")?.parentElement?.className).not.toContain(
      "flex-row-reverse",
    );
    expect(part("tool-row")?.className).toContain("line-b");
  });

  it("follows each choice", () => {
    const { box, part } = draw({
      sidebarSide: "right",
      tabBar: "bottom",
      toolRow: "left",
      bottomBar: "off",
    });
    expect(part("sidebar")?.className).toContain("line-l");
    expect(part("sidebar")?.parentElement?.className).toContain(
      "flex-row-reverse",
    );
    expect(part("tab-bar")?.className).toContain("line-t");
    const main = part("tab-bar")!.parentElement!;
    expect(main.lastElementChild).toBe(part("tab-bar"));
    expect(part("tool-row")?.className).toContain("flex-col");
    expect(part("bottom-bar")).toBeNull();
    expect(part("jobs-indicator")).toBeTruthy();
    expect(box.className).toContain("rounded-card");
  });

  it("puts the tab bar on top and marks a busy only bottom bar", () => {
    const { part } = draw({ tabBar: "top", bottomBar: "busy" });
    const tabs = part("tab-bar")!;
    expect(tabs.className).toContain("line-b");
    expect(tabs.parentElement!.firstElementChild).toBe(tabs);
    expect(part("bottom-bar")?.querySelector(".bg-accent")).toBeTruthy();
  });
});
