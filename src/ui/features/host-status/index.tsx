import { createElement, type ComponentType } from "react";
import type { PluginHostRecord, TermixApp } from "@/app-api";
import { PulseIcon } from "@/components/icons";
import { registerHostUptime } from "@/hosts/host-uptime";
import { lazyPart } from "@/lib/lazy-part";
import { createHistoryApi } from "./api";

const checked = (host: unknown) =>
  !!host && (host as PluginHostRecord).statusCheckEnabled !== false;

// The status dots are drawn by the layout. This adds the online history.
export function activate(app: TermixApp): void {
  const api = createHistoryApi(app.api);
  app.onDispose(registerHostUptime((ids) => api.percents(ids, 30)));

  const Card = lazyPart(() =>
    import("./OnlineHistoryCard").then((m) => m.createOnlineHistoryCard(api)),
  ) as unknown as ComponentType<Record<string, unknown>>;

  app.registerSlotContribution("host-page.tiles", {
    actionId: "host-status.history",
    titleKey: "history.title",
    icon: PulseIcon,
    kind: "component",
    component: Card,
    when: (context) => checked(context.host),
  });
  // The same card, to add on the host metrics page.
  app.registerSlotContribution("host-metrics.managers", {
    actionId: "host-status.history",
    titleKey: "history.title",
    icon: PulseIcon,
    kind: "component",
    component: (props: Record<string, unknown>) => createElement(Card, props),
  });
}
