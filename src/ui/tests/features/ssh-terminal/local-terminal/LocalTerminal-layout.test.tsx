import { cleanup, render } from "@testing-library/react";
import { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ref: { current: null as HTMLElement | null },
}));
vi.mock("react-xtermjs", () => ({
  useXTerm: () => ({ instance: null, ref: state.ref }),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  usePluginApi: () => null,
}));
vi.mock("@/components/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ theme: "dark" }),
}));
vi.mock("@/shell/ActionSlot", () => ({
  ComponentSlot: () => null,
}));
vi.mock("../../../../features/ssh-terminal/terminal-api", () => ({
  getDefaultAppearance: () => new Promise(() => {}),
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal-tools/TerminalContextMenu",
  () => ({
    TerminalContextMenu: () => null,
  }),
);

import { LocalTerminal } from "../../../../features/ssh-terminal/local-terminal/LocalTerminal";
import { applyTerminalPadding } from "../../../../features/ssh-terminal/terminal/terminal-padding";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("local terminal fitting inside its pane", () => {
  it.each([
    [300, 0],
    [301, 0],
    [400, 8],
    [600, 0],
    [601, 8],
    [800, 32],
  ])(
    "keeps every fitted row inside a %dpx pane with %dpx padding",
    (height, pad) => {
      render(<LocalTerminal instanceId="local" isVisible />);
      const mount = state.ref.current!;
      const wrapper = mount.parentElement!;
      const element = document.createElement("div");
      // The padding setting goes on xterm's own element, like SSH terminals.
      applyTerminalPadding({ element }, pad);
      mount.append(element);
      const computed = window.getComputedStyle.bind(window);
      const inset = (node: Element) => {
        const css = computed(node);
        return (
          (parseFloat(css.paddingTop) || 0) +
          (parseFloat(css.paddingBottom) || 0)
        );
      };
      // The terminal fills its pane: no frame or padding around the mount.
      expect(inset(wrapper) + inset(mount)).toBe(0);
      // jsdom has no layout engine. Supply the mount's border-box dimensions;
      // keep production markup, padding and FitAddon measurement logic real.
      vi.spyOn(window, "getComputedStyle").mockImplementation((node) => {
        const css = computed(node);
        if (node === mount) {
          return new Proxy(css, {
            get(target, property) {
              if (property === "getPropertyValue")
                return (name: string) =>
                  name === "height"
                    ? `${height}px`
                    : name === "width"
                      ? "900px"
                      : target.getPropertyValue(name);
              return Reflect.get(target, property);
            },
          });
        }
        return css;
      });
      const terminal = {
        element,
        options: { scrollback: 1000 },
        _core: {
          _renderService: {
            dimensions: { css: { cell: { width: 8, height: 16 } } },
          },
        },
      };
      const fit = new FitAddon();
      fit.activate(terminal as unknown as Terminal);
      const dimensions = fit.proposeDimensions()!;
      expect(dimensions.rows * 16 + pad * 2).toBeLessThanOrEqual(height);
      expect(dimensions.rows).toBe(Math.floor((height - pad * 2) / 16));
    },
  );
});
