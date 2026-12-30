import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => `[${key}]` }),
}));

import { FirewallCard } from "@/features/host-metrics/cards/FirewallCard";

const firewall = (status: string) =>
  ({ firewall: { type: "iptables", status, chains: [] } }) as never;

describe("FirewallCard", () => {
  it.each(["active", "inactive", "unknown"])(
    "translates the %s status",
    (status) => {
      render(<FirewallCard metrics={firewall(status)} />);
      expect(screen.getByText(`[hostMetrics.firewall.${status}]`)).toBeTruthy();
    },
  );
});
