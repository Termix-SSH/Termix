import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("@/features/host-metrics/cards/LiveUsage", () => ({
  LiveUsage: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/features/host-metrics/cards/PerformanceDetails", () => ({
  CpuPerformance: () => null,
}));
vi.mock("@/features/host-metrics/compare/ChartMenu", () => ({
  ChartMenu: () => null,
}));
vi.mock("@/features/host-metrics/cards/use-history-range.js", () => ({
  useHistoryRange: () => ({ range: "live" }),
}));

import { CpuCard } from "@/features/host-metrics/cards/CpuCard";

describe("CpuCard", () => {
  it("leaves room for two digit core numbers", () => {
    const { getByText } = render(
      <CpuCard
        metrics={
          {
            cpu: {
              percent: 10,
              cores: 12,
              load: null,
              perCore: Array.from({ length: 12 }, () => 10),
              coreIds: Array.from({ length: 12 }, (_, i) => String(i)),
            },
          } as never
        }
        history={[]}
        hostId={1}
      />,
    );
    // The icon width only holds "#9", so "#10" ran into its bar.
    expect(getByText("#11").className).toContain("w-control");
  });
});
