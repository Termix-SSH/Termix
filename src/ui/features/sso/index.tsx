import { lazyPart } from "@/lib/lazy-part";
import type { TermixApp } from "@/app-api";

// Screens load when first drawn.
const LinkedAccounts = lazyPart(() =>
  import("./LinkedAccounts").then((m) => m.LinkedAccounts),
);
const ProvidersSetting = lazyPart(() =>
  import("./ProvidersSetting").then((m) => m.ProvidersSetting),
);

// Termix draws the sign in buttons itself from the providers the backend
// lists; this plugin's screens are the linked accounts and provider settings.
export function activate(app: TermixApp): void {
  app.registerLoginMethod({
    id: "oidc",
    titleKey: "loginWithSso",
    enrollment: LinkedAccounts,
  });
  app.registerSettingsComponent("providers", ProvidersSetting);
}
