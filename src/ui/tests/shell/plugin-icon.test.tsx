import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Bell } from "lucide-react";
import { PlugIcon } from "@/components/icons";
import { PluginIcon } from "@/shell/plugin-icon";
import { pluginIcon } from "@/shell/plugin-icon-component";

describe("pluginIcon", () => {
  it("keeps a real icon component", () => {
    expect(pluginIcon(Bell)).toBe(Bell);
    function Drawn() {
      return <svg data-drawn="" />;
    }
    expect(pluginIcon(Drawn)).toBe(Drawn);
  });

  it("gives the plugin glyph for a missing or unusable icon", () => {
    expect(pluginIcon(undefined)).toBe(PlugIcon);
    expect(pluginIcon(null)).toBe(PlugIcon);
    expect(pluginIcon("Power")).toBe(PlugIcon);
    expect(pluginIcon({ $icon: "Power" })).toBe(PlugIcon);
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
    expect(container.querySelector(".octicon-plug")).toBeTruthy();
  });
});
