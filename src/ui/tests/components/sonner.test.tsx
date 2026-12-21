import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { Toaster, ToastCard } from "@/components/sonner";

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ mode: "dark" }),
}));

describe("ToastCard", () => {
  it("draws one box for a custom toast", async () => {
    render(<Toaster />);
    act(() => {
      toast.custom(() => <ToastCard data-testid="card">Hello</ToastCard>);
    });
    const card = await screen.findByTestId("card");
    const boxes = [];
    for (let el: HTMLElement | null = card; el; el = el.parentElement) {
      if (el.classList.contains("line-box")) boxes.push(el);
    }
    expect(boxes).toHaveLength(1);
    expect(card.classList.contains("line-box")).toBe(false);
  });
});
