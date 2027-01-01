import { describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { createElement, createRef, type ComponentType, type Ref } from "react";
import {
  decodeHostIconValue,
  rowIconToWire,
  shellIconToWire,
} from "@/plugin-host/frames/host-icons";
import { decodeIcon } from "@/plugin-frame/frame-icons";
import { withIconBoundary } from "@/plugin-host/scope";
import type { LucideIcon } from "lucide-react";
import { TerminalIcon } from "@/components/icons";

describe("plugin icons in the shell", () => {
  it("passes the ref through without a React warning", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const Icon = decodeHostIconValue({ $icon: "Power" }) as ComponentType<{
      ref?: Ref<SVGSVGElement>;
    }>;
    expect(typeof Icon).toBe("object");
    const ref = createRef<SVGSVGElement>();
    render(createElement(Icon, { ref }));
    await waitFor(() => expect(ref.current?.tagName).toBe("svg"));
    const forwardRefWarning = error.mock.calls.some((call) =>
      String(call[0]).includes("forwardRef render functions"),
    );
    expect(forwardRefWarning).toBe(false);
    error.mockRestore();
  });
});

// Old plugins list other parts' actions in their own frame and render each
// icon without checking it, so one that goes missing breaks their whole page.
describe("icons handed on to another frame", () => {
  const node = [["path", { d: "M1 1h2" }]];

  it("keeps the shapes a framed plugin sent", () => {
    const icon = decodeHostIconValue({ $icon: "Power", node });
    expect(rowIconToWire(icon)).toEqual({ $icon: "Power", node });
    // The same name from another plugin keeps its own shapes.
    const other = [["circle", { cx: 1, cy: 1, r: 1 }]];
    expect(
      rowIconToWire(decodeHostIconValue({ $icon: "Power", node: other })),
    ).toEqual({ $icon: "Power", node: other });
  });

  it("finds the shapes behind a plugin's error boundary", () => {
    const Wrapped = withIconBoundary(
      "demo",
      decodeHostIconValue({
        $icon: "Power",
        node,
      }) as LucideIcon,
    );
    expect(rowIconToWire(Wrapped)).toEqual({ $icon: "Power", node });
  });

  it("keeps the name of one sent without shapes", () => {
    const icon = decodeHostIconValue({ $icon: "Zap" });
    expect(shellIconToWire(icon)).toEqual({ $icon: "Zap" });
  });

  it("draws one of Termix's own icons in the frame", () => {
    const wire = rowIconToWire(TerminalIcon);
    expect(wire.$icon).toBe("Terminal");
    const drawn = decodeIcon(wire)!;
    const { container } = render(createElement(drawn));
    expect(container.querySelector("svg path")).not.toBeNull();
  });

  it("sends the plugin glyph for one it cannot send", () => {
    expect(rowIconToWire(() => null)).toEqual({ $icon: "Puzzle" });
    expect(rowIconToWire(undefined)).toEqual({ $icon: "Puzzle" });
    expect(shellIconToWire(undefined)).toBeUndefined();
    expect(decodeIcon(rowIconToWire(undefined))).toBeTruthy();
  });
});
