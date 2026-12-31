import type { ComponentType } from "react";
import type { TermixApp } from "@/app-api";
import { lazyPart } from "@/lib/lazy-part";
import { requestManage } from "@/manage/manage-requests";
import { PROFILES_PAGE_ID } from "./types";

const VaultAuthEditor = lazyPart(() =>
  import("./VaultAuthEditor").then((m) => m.VaultAuthEditor),
);
const SshCertOverlay = lazyPart(() =>
  import("./SshCertOverlay").then((m) => m.SshCertOverlay),
);
const ProfilesPage = lazyPart(() =>
  import("./ProfilesPage").then((m) => m.ProfilesPage),
);
const RedirectUriSetting = lazyPart(() =>
  import("./RedirectUriSetting").then((m) => m.RedirectUriSetting),
);

/** "vault" and "stepca" are the old types old clients may still save. */
const CERT_AUTH_TYPES = new Set(["ssh-cert", "vault", "stepca"]);

/** Only hosts that use this auth, or reach it through a jump host, need it. */
export function needsSignIn(context: Record<string, unknown>): boolean {
  const host = context.host as
    { authType?: string; jumpHosts?: unknown[] } | undefined;
  return (
    CERT_AUTH_TYPES.has(host?.authType ?? "") ||
    (host?.jumpHosts?.length ?? 0) > 0
  );
}

export function activate(app: TermixApp): void {
  app.registerSshAuthEditor({
    authType: "ssh-cert",
    titleKey: "hosts.filterAuthSshCert",
    component: VaultAuthEditor as never,
  });
  app.registerSlotContribution("terminal.overlay", {
    actionId: "vault.signIn",
    when: needsSignIn,
    titleKey: "dialog.title",
    kind: "component",
    component: SshCertOverlay as unknown as ComponentType<
      Record<string, unknown>
    >,
  });
  // The profile manager, a sub page of Credentials.
  app.registerAction(
    PROFILES_PAGE_ID,
    () => requestManage({ kind: "credential-page", pageId: PROFILES_PAGE_ID }),
    { permission: "use" },
  );
  app.registerSlotContribution("credentials.pages", {
    actionId: PROFILES_PAGE_ID,
    titleKey: "profiles.title",
    kind: "component",
    component: ProfilesPage as unknown as ComponentType<
      Record<string, unknown>
    >,
  });
  app.registerSettingsComponent("redirectUri", RedirectUriSetting);
}
