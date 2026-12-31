import { lazyPart } from "@/lib/lazy-part";
import { CloudIcon } from "@/components/icons";
import type { TermixApp } from "@/app-api";
import { followActiveAccount } from "./follow-active";
import { setApp } from "./app";
import { remoteOf, useRemoteStatusValue } from "./RemoteHost";
import { subscribeSyncStatus } from "./sync/status";
import { useSyncAttentionCount, useSyncTone } from "./sync/use-sync-status";

// Screens load when first drawn.
const AccountSwitcher = lazyPart(() =>
  import("./AccountSwitcher").then((m) => m.AccountSwitcher),
);
const SitesCard = lazyPart(() =>
  import("./SitesCard").then((m) => m.SitesCard),
);
const SitesSetting = lazyPart(() =>
  import("./SitesTab").then((m) => m.SitesSetting),
);
const SyncPanel = lazyPart(() =>
  import("./sync/SyncPanel").then((m) => m.SyncPanel),
);

export const ACCOUNT_SLOT = "shell.accountSwitcher";

export function activate(app: TermixApp): void {
  setApp(app);

  app.registerSlotContribution(ACCOUNT_SLOT, {
    actionId: "sync.accountSwitcher",
    titleKey: "accounts.title",
    kind: "component",
    component: AccountSwitcher,
    order: 10,
  });

  app.registerPanel("sync", SyncPanel);
  app.registerRailItem({
    id: "sync",
    icon: CloudIcon,
    titleKey: "sync.navTitle",
    kind: "panel",
    electronOnly: true,
    placement: "footer",
    group: "system",
    useBadge: useSyncAttentionCount,
    useStatus: useSyncTone,
  } as Parameters<typeof app.registerRailItem>[0]);

  app.onDispose(
    app.tabs.onReady(() => {
      void followActiveAccount(app.api).catch(() => {});
    }),
  );

  // Keeps the sync status polled while the app is open, so views reload after
  // a pass even when no panel shows it.
  app.onDispose(subscribeSyncStatus(() => {}));

  app.registerDashboardCard({
    id: "sync-sites",
    titleKey: "card.title",
    defaultPanel: "side",
    defaultHeight: 120,
    frame: "framed",
    component: SitesCard,
  });

  app.registerSettingsComponent("sites", SitesSetting);

  app.registerHostStatusIndicator({
    id: "site-status",
    when: (host) => remoteOf(host, "sync") !== null,
    useValue: useRemoteStatusValue,
  });
}

export function deactivate(): void {
  setApp(null);
}
