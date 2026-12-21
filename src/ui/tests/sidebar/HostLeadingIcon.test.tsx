import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import { registerHostIcon } from "@/sidebar/host-contributions";
import { dataReporter } from "@/components/data-view/data-reporter";
import { parseDataValue } from "@/components/data-view/data-value";
import type { Host } from "@/types/ui-types";
import { rememberHostOs, resetHostOs } from "@/hosts/host-os";

const disposers: Array<() => void> = [];
afterEach(() => {
  cleanup();
  localStorage.clear();
  resetHostOs();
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

describe("HostLeadingIcon OS logo", () => {
  it("shows the logo of the OS the host last reported", () => {
    rememberHostOs(1, "Ubuntu 24.04 LTS");
    const { container } = render(
      <HostLeadingIcon host={host} fallback={<i data-testid="fallback" />} />,
    );
    const logo = container.querySelector("[data-os-logo]");
    expect(logo?.getAttribute("data-os-logo")).toBe("ubuntu");
    expect(logo?.getAttribute("aria-label")).toBe("Ubuntu 24.04 LTS");
    expect(container.querySelector("[data-testid=fallback]")).toBeNull();
  });

  it("lets a plugin icon win over the OS logo", () => {
    rememberHostOs(1, "Debian GNU/Linux 13");
    icon("a", { shape: "icon", image: PNG });
    const { container } = render(<HostLeadingIcon host={host} />);
    expect(container.querySelector("[data-os-logo]")).toBeNull();
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("falls back when the OS is unknown", () => {
    rememberHostOs(1, "Plan 9");
    const { getByTestId } = render(
      <HostLeadingIcon host={host} fallback={<i data-testid="fallback" />} />,
    );
    expect(getByTestId("fallback")).toBeTruthy();
  });
});

describe("HostLeadingIcon picked icon", () => {
  it("draws the icon the user picked over plugin icons and the OS logo", () => {
    rememberHostOs(1, "Debian GNU/Linux 13");
    icon("a", { shape: "icon", image: PNG });
    const picked = { ...host, icon: "ubuntu" } as Host;
    const { container } = render(<HostLeadingIcon host={picked} />);
    expect(
      container.querySelector("[data-os-logo]")?.getAttribute("data-os-logo"),
    ).toBe("ubuntu");
    expect(container.querySelector("img")).toBeNull();
  });

  it("draws a glyph, including old Lucide names", () => {
    const picked = { ...host, icon: "flask-conical" } as Host;
    const { container } = render(<HostLeadingIcon host={picked} />);
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.querySelector("[data-os-logo]")).toBeNull();
  });

  it("ignores a name it can't draw", () => {
    rememberHostOs(1, "Ubuntu 24.04 LTS");
    const picked = { ...host, icon: "not-a-real-icon" } as Host;
    const { container } = render(<HostLeadingIcon host={picked} />);
    expect(
      container.querySelector("[data-os-logo]")?.getAttribute("data-os-logo"),
    ).toBe("ubuntu");
  });
});
