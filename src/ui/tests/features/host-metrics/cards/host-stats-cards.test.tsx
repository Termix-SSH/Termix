import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ServerMetrics } from "../../../../../types/host-metrics/metrics";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({
    t: (key: string, values?: object) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
  useSettings: () => ({ values: {} }),
}));

const { FirewallCard } =
  await import("@/features/host-metrics/cards/FirewallCard");
const { LoginStatsCard } =
  await import("@/features/host-metrics/cards/LoginStatsCard");
const { SystemCard } = await import("@/features/host-metrics/cards/SystemCard");
const { TemperatureCard } =
  await import("@/features/host-metrics/cards/TemperatureCard");
const { cardWorksOn } = await import("@/features/host-metrics/cards");

const metrics = (value: object) => value as unknown as ServerMetrics;

afterEach(cleanup);

describe("cards on Windows, macOS and FreeBSD", () => {
  it("say why they are empty", () => {
    render(
      <>
        <TemperatureCard
          hostId={1}
          metrics={metrics({
            unavailable: { temperature: "mac_temperature" },
          })}
        />
        <LoginStatsCard
          metrics={metrics({ unavailable: { login_stats: "needs_admin" } })}
        />
        <FirewallCard
          metrics={metrics({
            firewall: { type: "none", status: "unknown", chains: [] },
            unavailable: { firewall: "needs_admin" },
          })}
        />
      </>,
    );
    expect(
      screen.getByText("hostStatsNotes.macTemperature"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("hostStatsNotes.needsAdmin")).toHaveLength(2);
  });

  it("list each firewall profile with its rules", () => {
    render(
      <FirewallCard
        metrics={metrics({
          firewall: {
            type: "windows",
            status: "active",
            chains: [
              { name: "Domain", policy: "DROP", rules: [], ruleCount: 7 },
              { name: "Public", policy: "OFF", rules: [] },
            ],
          },
        })}
      />,
    );
    expect(screen.getByText("Domain")).toBeInTheDocument();
    expect(
      screen.getByText("DROP | 7 hostMetrics.firewall.rules"),
    ).toBeInTheDocument();
    expect(screen.getByText("OFF")).toBeInTheDocument();
  });

  it("show the battery of a laptop", () => {
    render(
      <SystemCard
        metrics={metrics({
          system: { hostname: "mac", os: "macOS" },
          battery: { percent: 61, charging: true },
        })}
      />,
    );
    expect(
      screen.getByText('hostStatsNotes.charging {"percent":61}'),
    ).toBeInTheDocument();
  });

  it("leave out what Windows can't run", () => {
    expect(cardWorksOn("top_memory", "windows")).toBe(false);
    expect(cardWorksOn("disk_breakdown", "windows")).toBe(false);
    expect(cardWorksOn("health_check", "windows")).toBe(true);
    expect(cardWorksOn("top_memory", "freebsd")).toBe(true);
    expect(cardWorksOn("top_memory", undefined)).toBe(true);
  });
});
