import { beforeEach, describe, expect, it, vi } from "vitest";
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

import { DefaultThemeSettings } from "@/look/DefaultThemeSettings";

beforeEach(() => {
  look.choose.mockReset();
  toast.success.mockClear();
  toast.error.mockClear();
});

describe("DefaultThemeSettings", () => {
  it("shows nothing to someone who is not an admin", () => {
    const { container } = render(<DefaultThemeSettings isAdmin={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("saves the default theme an admin picks", async () => {
    look.choose.mockResolvedValue(undefined);
    const { container } = render(<DefaultThemeSettings isAdmin />);
    const select = container.querySelector("select")!;
    expect(screen.getAllByRole("option", { hidden: true }).length).toBe(3);
    fireEvent.change(select, { target: { value: "light" } });
    expect(look.choose).toHaveBeenCalledWith("light");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("goes back to following the default, and says when saving fails", async () => {
    look.choose.mockRejectedValue(new Error("x"));
    const { container } = render(<DefaultThemeSettings isAdmin />);
    fireEvent.change(container.querySelector("select")!, {
      target: { value: "" },
    });
    expect(look.choose).toHaveBeenCalledWith(null);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });
});
