import type { ComponentType } from "react";
import type { TabProps, TermixApp } from "@/app-api";
import { LockIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { requestManage } from "@/manage/manage-requests";
import { SOURCES_PAGE_ID, UNLOCK_TAB_ID } from "./types";

const SecretManagerFields = lazyPart(() =>
  import("./SecretManagerFields").then((m) => m.SecretManagerFields),
);
const SourcesPage = lazyPart(() =>
  import("./SourcesPage").then((m) => m.SourcesPage),
);
const VaultUnlockTab = lazyPart(() =>
  import("./VaultUnlockTab").then((m) => m.VaultUnlockTab),
);

// The backend resolves references for every connection. These are the screens
// that make and use them.
export function activate(app: TermixApp): void {
  // The Secret manager choice of the host and credential forms.
  app.registerComponent(
    "credentials.secretManager",
    SecretManagerFields as unknown as ComponentType<Record<string, unknown>>,
  );
  app.registerAction(SOURCES_PAGE_ID, () =>
    requestManage({ kind: "credential-page", pageId: SOURCES_PAGE_ID }),
  );
  app.registerSlotContribution("credentials.pages", {
    actionId: SOURCES_PAGE_ID,
    titleKey: "title",
    kind: "component",
    component: SourcesPage as unknown as ComponentType<Record<string, unknown>>,
  });
  if (app.guest) return;
  app.registerTab(
    UNLOCK_TAB_ID,
    VaultUnlockTab as unknown as ComponentType<TabProps>,
    {
      icon: LockIcon,
      titleKey: "unlock.title",
      hostless: true,
      singleton: true,
    },
  );
  app.registerPaletteEntry({
    id: UNLOCK_TAB_ID,
    titleKey: "unlock.title",
    icon: LockIcon,
    keywords: ["bitwarden", "vaultwarden", "unlock", "vault"],
    scope: "global",
    run: (shell) => shell.openSingletonTab(UNLOCK_TAB_ID),
  });
}
