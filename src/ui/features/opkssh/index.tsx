import type { ComponentType } from "react";
import type { TermixApp } from "@/app-api";
import { SignOutIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { signOut } from "./sign-out";

const OpksshOverlay = lazyPart(() =>
  import("./OpksshOverlay").then((m) => m.OpksshOverlay),
);
const RedirectUriSetting = lazyPart(() =>
  import("./RedirectUriSetting").then((m) => m.RedirectUriSetting),
);

/** Only hosts that use this auth, or reach it through a jump host, need it. */
export function needsSignIn(context: Record<string, unknown>): boolean {
  const host = context.host as
    { authType?: string; jumpHosts?: unknown[] } | undefined;
  return host?.authType === "opkssh" || (host?.jumpHosts?.length ?? 0) > 0;
}

// The host editor lists the auth type from the backend provider, so only the
// terminal sign-in and the admin setting are drawn here.
export function activate(app: TermixApp): void {
  app.registerSlotContribution("terminal.overlay", {
    actionId: "opkssh.signIn",
    when: needsSignIn,
    titleKey: "dialog.title",
    kind: "component",
    component: OpksshOverlay as unknown as ComponentType<
      Record<string, unknown>
    >,
  });
  app.registerHostContextMenuItem({
    id: "opkssh.signOut",
    titleKey: "signOut.menu",
    icon: SignOutIcon,
    when: (host) => (host as { authType?: string }).authType === "opkssh",
    run: (host) => void signOut(app, host),
  });
  app.registerSettingsComponent("redirectUri", RedirectUriSetting);
}
