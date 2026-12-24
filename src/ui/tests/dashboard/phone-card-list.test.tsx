import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PhoneCardList } from "@/dashboard/PhoneCardList";
import { moveCard } from "@/dashboard/card-order";
import { readingOrder } from "@/dashboard/card-order";

afterEach(cleanup);

const slots = [
  { id: "b", x: 6, y: 112, w: 6, h: 300 },
  { id: "fleet", x: 0, y: 0, w: 12, h: 112 },
  { id: "a", x: 0, y: 112, w: 6, h: 300 },
];

describe("phone card list", () => {
  it("reads cards top to bottom, then left to right", () => {
    expect(readingOrder(slots).map((s) => s.id)).toEqual(["fleet", "a", "b"]);
  });

  it("moves a card by swapping places with its neighbor", () => {
    const next = moveCard(slots, "b", -1);
    expect(readingOrder(next).map((s) => s.id)).toEqual(["fleet", "b", "a"]);
  });

  it("keeps a wide card inside the row and nothing overlapping", () => {
    const next = moveCard(slots, "fleet", 1);
    for (const slot of next) expect(slot.x + slot.w).toBeLessThanOrEqual(12);
    expect(readingOrder(next)[0].id).toBe("a");
    const fleet = next.find((s) => s.id === "fleet")!;
    const a = next.find((s) => s.id === "a")!;
    expect(fleet.y).toBeGreaterThanOrEqual(a.y + (a.h ?? 0));
  });

  it("does nothing at the ends", () => {
    expect(moveCard(slots, "fleet", -1)).toBe(slots);
    expect(moveCard(slots, "b", 1)).toBe(slots);
  });

  it("removes and adds cards", () => {
    const onChange = vi.fn();
    const onAdd = vi.fn();
    render(
      <PhoneCardList
        slots={slots}
        label={(id) => `Card ${id}`}
        onChange={onChange}
        entries={[
          { id: "clock", title: "Clock", group: "Widgets", kind: "card" },
          {
            id: "fleet",
            title: "Fleet",
            group: "Dashboard",
            kind: "card",
            placed: true,
          },
        ]}
        onAdd={onAdd}
      />,
    );
    expect(screen.getByText("Card a")).toBeTruthy();
    expect(screen.queryByText("Fleet")).toBeNull();
    fireEvent.click(screen.getByText("Clock"));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ id: "clock" }),
    );
    const remove = screen.getAllByRole("button", {
      name: /dashboard.edit.remove|Remove/,
    });
    fireEvent.click(remove[0]);
    expect(onChange.mock.calls[0][0].map((s: { id: string }) => s.id)).toEqual([
      "b",
      "a",
    ]);
  });
});
