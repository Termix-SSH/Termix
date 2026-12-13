import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const look = vi.hoisted(() => ({ loaded: false }));
const store = vi.hoisted(() => ({ settled: false }));

vi.mock("@/look/theme-choice", () => ({
  useLookState: () => ({ loaded: look.loaded, response: null }),
}));
vi.mock("@/look/use-look-theme", () => ({ useLookTheme: () => undefined }));
vi.mock("@/plugin-host/plugin-store", () => ({
  usePluginStore: () => ({ settled: store.settled }),
}));
vi.mock("@/features/classic-layout/layout/ClassicLayout", () => ({
  ClassicLayout: () => <div>the shell</div>,
}));

import { ShellLayout } from "@/shell/ShellLayout";

describe("ShellLayout", () => {
  it("waits for the theme and the plugin list, then draws the one shell", async () => {
    const { rerender } = render(<ShellLayout />);
    expect(screen.queryByText("the shell")).toBeNull();
    look.loaded = true;
    rerender(<ShellLayout />);
    expect(screen.queryByText("the shell")).toBeNull();
    store.settled = true;
    rerender(<ShellLayout />);
    expect(await screen.findByText("the shell")).toBeTruthy();
  });
});
