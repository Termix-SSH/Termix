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
    />,
  );
  expect(screen.getByRole("tablist").dataset.slot).toBe("button-group");
  expect(
    screen.getByRole("tab", { name: "General" }).getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: /Metrics/ }));
  expect(onTabChange).toHaveBeenCalledWith("metrics");
});
