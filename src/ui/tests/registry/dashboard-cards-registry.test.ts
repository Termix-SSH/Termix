import { afterEach, describe, expect, it } from "vitest";
import {
  registerDashboardCard,
  registeredDashboardCardList,
  resetDashboardCards,
} from "@/registry/dashboard-cards-registry";

const FAKE_CARD_ID = "__test_plugin_dashboard_card__";

describe("registerDashboardCard seam", () => {
  afterEach(() => {
    resetDashboardCards();
  });

  it("is not registered by default", () => {
    expect(registeredDashboardCardList()).toEqual([]);
  });

  it("registers and unregisters a plugin dashboard card", () => {
    const drop = registerDashboardCard({
      id: FAKE_CARD_ID,
      titleKey: "nav.fakePluginItem",
      component: () => null,
    });

    expect(registeredDashboardCardList().map((c) => c.id)).toContain(
      FAKE_CARD_ID,
    );

    drop();

    expect(registeredDashboardCardList().map((c) => c.id)).not.toContain(
      FAKE_CARD_ID,
    );
  });
});
