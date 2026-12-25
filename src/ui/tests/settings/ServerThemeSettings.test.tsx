import { beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_THEMES } from "@/look/theme-registry";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const look = vi.hoisted(() => ({
  response: { themeId: null, defaults: { theme: null as string | null } },
  choose: vi.fn(async () => {}),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("@/look/theme-choice", () => ({
  useLookState: () => ({ loaded: true, response: look.response }),
  chooseDefaultTheme: look.choose,
}));
vi.mock("sonner", () => ({ toast }));

import { ServerThemeSettings } from "@/settings/you/ThemeSettings";
vi.mock("@/components/panel-layout", () => ({
  ToolbarSelect: ({
    options,
    value,
    onChange,
  }: {
    options: { value: string; label: string }[];
    value: string;
    onChange: (v: string) => void;
  }) => (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

beforeEach(() => {
  look.choose.mockReset();
  toast.success.mockClear();
  toast.error.mockClear();
});

describe("DefaultThemeSettings", () => {
  it("saves the default theme an admin picks", async () => {
    look.choose.mockResolvedValue(undefined);
    const { container } = render(<ServerThemeSettings />);
    const select = container.querySelector("select")!;
    // System and every built in theme.
    expect(screen.getAllByRole("option", { hidden: true }).length).toBe(
      BUILTIN_THEMES.length + 1,
    );
    fireEvent.change(select, { target: { value: "light" } });
    expect(look.choose).toHaveBeenCalledWith("light");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("goes back to following the default, and says when saving fails", async () => {
    look.choose.mockRejectedValue(new Error("x"));
    const { container } = render(<ServerThemeSettings />);
    fireEvent.change(container.querySelector("select")!, {
      target: { value: "system" },
    });
    expect(look.choose).toHaveBeenCalledWith(null);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });
});
