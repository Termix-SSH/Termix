import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TabStrip } from "@/components/tab-strip";

afterEach(cleanup);

it("is a button group of tabs and reports the picked one", () => {
  const onTabChange = vi.fn();
  render(
    <TabStrip
      tabs={[
        { id: "general", label: "General" },
        { id: "metrics", label: "Metrics", count: 3 },
      ]}
      activeTab="general"
      onTabChange={onTabChange}
      trailing={<span>extra</span>}
    />,
  );
  expect(screen.getByRole("tablist").dataset.slot).toBe("button-group");
  expect(
    screen.getByRole("tab", { name: "General" }).getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: /Metrics/ }));
  expect(onTabChange).toHaveBeenCalledWith("metrics");
  expect(screen.getByText("extra")).toBeTruthy();
});

it("marks the tab isActive picks", () => {
  render(
    <TabStrip
      tabs={[
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ]}
      activeTab="a"
      isActive={(id) => id === "b"}
      onTabChange={() => {}}
    />,
  );
  expect(
    screen.getByRole("tab", { name: "B" }).getAttribute("aria-selected"),
  ).toBe("true");
});
