import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerMetrics } from "../../../../../types/host-metrics/metrics.js";

vi.mock("@/features/host-metrics/host-metrics-api", () => ({
  useHostMetricsApi: () => ({ getMetricsHistory: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, o?: { count?: number }) =>
      o?.count === undefined ? key : `${key}:${o.count}`,
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

import { DiskCard } from "@/features/host-metrics/cards/DiskCard";
import { SystemCard } from "@/features/host-metrics/cards/SystemCard";
import { HistoryRangeProvider } from "@/features/host-metrics/cards/history-range";

const metrics = (extra: Partial<ServerMetrics>) =>
  ({
    cpu: { percent: 0, cores: 1, load: null },
    memory: { percent: 0, usedGiB: 0, totalGiB: 1 },
    disk: { percent: 40, usedHuman: "4G", totalHuman: "10G" },
    lastChecked: "",
    ...extra,
  }) as ServerMetrics;

afterEach(cleanup);

describe("DiskCard", () => {
  const draw = (disk: object) =>
    render(
      <HistoryRangeProvider hostId={1}>
        <DiskCard
          metrics={metrics({ disk: disk as ServerMetrics["disk"] })}
          history={[]}
          hostId={1}
        />
      </HistoryRangeProvider>,
    );

  it("shows inode use next to disk use", () => {
    draw({
      percent: 40,
      usedHuman: "4G",
      totalHuman: "10G",
      inodesPercent: 91.4,
    });
    expect(screen.getByText("hostMetrics.inodes")).toBeInTheDocument();
    expect(screen.getByText("91%")).toBeInTheDocument();
  });

  it("leaves it out where the filesystem has no inode count", () => {
    draw({ percent: 40, usedHuman: "4G", totalHuman: "10G" });
    expect(screen.queryByText("hostMetrics.inodes")).toBeNull();
  });
});

describe("SystemCard", () => {
  it("has a line for waiting updates once they are known", () => {
    const system = { hostname: "web", os: "Debian", kernel: "6.12" };
    const view = render(
      <SystemCard metrics={metrics({ system: system as never })} />,
    );
    expect(screen.queryByText("hostsPage.updates")).toBeNull();
    view.rerender(
      <SystemCard
        metrics={metrics({
          system: system as never,
          updates: { pending: 7, security: 1, rebootNeeded: true } as never,
        })}
      />,
    );
    expect(
      screen.getByText(
        "hostsPage.updatesWaiting | hostsPage.securityUpdates | hostsPage.restartNeeded",
      ),
    ).toBeInTheDocument();
  });
});
