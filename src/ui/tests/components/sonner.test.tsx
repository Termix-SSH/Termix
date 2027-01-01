import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { Toaster, ToastCard } from "@/components/sonner";

vi.mock("@/look/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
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
    // The title slot around it is bold.
    expect(card.classList.contains("font-normal")).toBe(true);
  });
});

describe("Toaster", () => {
  it("keeps the lines of a text apart", async () => {
    render(<Toaster />);
    act(() => {
      toast.warning("Two changes", { description: "one\ntwo" });
    });
    const text = await screen.findByText(/one/);
    expect(text.closest(".whitespace-pre-line")).not.toBeNull();
  });

  it("keeps the loading spinner inside the icon slot, centered in the row", async () => {
    render(<Toaster />);
    act(() => {
      toast.loading("Working");
    });
    const title = await screen.findByText("Working");
    const row = title.closest("[data-sonner-toast]") as HTMLElement;
    const icon = row.querySelector("[data-icon]") as HTMLElement;
    // The app's spinner, not the library's grey bars.
    expect(icon.querySelector('[data-slot="spinner"]')).not.toBeNull();
    expect(row.querySelector(".sonner-loading-bar")).toBeNull();
    expect(icon.classList.contains("relative")).toBe(true);
    expect(icon.classList.contains("size-4")).toBe(true);
    // Sonner's own gray is not a theme color.
    expect(icon.className).toContain("[&_.sonner-loading-bar]:bg-fg-dim!");
    expect(row.classList.contains("items-center")).toBe(true);
  });
});
