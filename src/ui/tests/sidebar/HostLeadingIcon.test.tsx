import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import { registerHostIcon } from "@/sidebar/host-contributions";
import { dataReporter } from "@/components/data-view/data-reporter";
import { parseDataValue } from "@/components/data-view/data-value";
import type { Host } from "@/types/ui-types";

const disposers: Array<() => void> = [];
afterEach(() => {
  cleanup();
  while (disposers.length) disposers.pop()!();
});

const host = { id: 1, name: "web" } as unknown as Host;
const PNG = "data:image/png;base64,iVBORw0KGgo=";

function icon(id: string, value: unknown, order?: number) {
  disposers.push(
    registerHostIcon({
      id,
      order,
      when: () => true,
      value: dataReporter(() => value, ["icon"]),
    }),
  );
}

describe("host icon values (#2047)", () => {
  it("keeps inline pictures and drops links to other sites", () => {
    expect(parseDataValue({ shape: "icon", image: PNG })).toEqual([
      { shape: "icon", image: PNG },
    ]);
    expect(
      parseDataValue({ shape: "icon", image: "https://example.com/a.png" }),
    ).toBeNull();
    expect(
      parseDataValue({ shape: "icon", image: "data:text/html;base64,PGI+" }),
    ).toBeNull();
  });

  it("cuts text to 3 characters and checks the corner", () => {
    expect(
      parseDataValue({
        shape: "icon",
        text: "PROD",
        corner: { tone: "bad", icon: "not an icon" },
      }),
    ).toEqual([{ shape: "icon", text: "PRO", corner: { tone: "bad" } }]);
  });
});

describe("HostLeadingIcon (#2047)", () => {
  it("draws the first plugin's icon by order", () => {
    icon("b", { shape: "icon", text: "B" }, 2);
    icon("a", { shape: "icon", image: PNG }, 1);
    const { container } = render(<HostLeadingIcon host={host} />);
    expect(container.querySelectorAll("[data-data-icon]")).toHaveLength(1);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(PNG);
  });

  it("falls through a plugin with no answer", () => {
    icon("a", null, 1);
    icon("b", { shape: "icon", icon: "Server", color: "#f00" }, 2);
    const { container } = render(<HostLeadingIcon host={host} size="large" />);
    const glyph = container.querySelector("[data-data-icon]");
    expect(glyph?.className).toContain("size-control");
    expect(glyph?.querySelector("svg")).not.toBeNull();
  });

  it("shows the fallback when no plugin has an icon", () => {
    const { getByText } = render(
      <HostLeadingIcon host={host} fallback={<span>none</span>} />,
    );
    expect(getByText("none")).toBeTruthy();
  });
});
