import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Bell, Puzzle } from "lucide-react";
import { PluginIcon, pluginIcon } from "@/features/classic-layout/plugin-icon";

describe("pluginIcon", () => {
  it("keeps a real icon component", () => {
    expect(pluginIcon(Bell)).toBe(Bell);
    function Drawn() {
      return <svg data-drawn="" />;
    }
    expect(pluginIcon(Drawn)).toBe(Drawn);
  });

  it("gives the plugin glyph for a missing or unusable icon", () => {
    expect(pluginIcon(undefined)).toBe(Puzzle);
    expect(pluginIcon(null)).toBe(Puzzle);
    expect(pluginIcon("Power")).toBe(Puzzle);
    expect(pluginIcon({ $icon: "Power" })).toBe(Puzzle);
  });

  it("draws an element icon as it is, with a stable component", () => {
    const element = <Bell />;
    expect(pluginIcon(element)).toBe(pluginIcon(element));
    const { container } = render(<PluginIcon icon={element} />);
    expect(container.querySelector(".lucide-bell")).toBeTruthy();
  });

  it("never crashes on what older Termix versions hand a layout", () => {
    const { container } = render(
      <div>
        <PluginIcon icon={undefined} className="size-4" />
        <PluginIcon icon={Bell} className="size-4" />
      </div>,
    );
    expect(container.querySelectorAll("svg")).toHaveLength(2);
    expect(container.querySelector(".lucide-puzzle")).toBeTruthy();
  });
});
