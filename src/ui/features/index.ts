import type { FrontendModule } from "@/app-api";

/**
 * Frontends of the features built into core, by their old plugin id. Each
 * loads on demand and registers through the same app the plugins get.
 */
const FEATURE_FRONTENDS: Record<string, () => Promise<FrontendModule>> = {
  "acme-ssl": () => import("./acme-ssl"),
  alerts: () => import("./alerts"),
  "audit-tools": () => import("./audit-tools"),
  "classic-layout": () => import("./classic-layout"),
  // The look lives in core (src/ui/theme), so it registers nothing.
  "classic-themes": () => Promise.resolve({ activate: () => {} }),
  "cloud-providers": () => import("./cloud-providers"),
  docker: () => import("./docker"),
  "host-metrics": () => import("./host-metrics"),
  "file-manager": () => import("./file-manager"),
  homepage: () => import("./homepage"),
  ldap: () => import("./ldap"),
  "login-security": () => import("./login-security"),
  proxmox: () => import("./proxmox"),
  serial: () => import("./serial"),
  "session-recording": () => import("./session-recording"),
  "session-sharing": () => import("./session-sharing"),
  snippets: () => import("./snippets"),
  "ssh-terminal": () => import("./ssh-terminal"),
  "step-ca": () => import("./step-ca"),
  "secret-sources": () => import("./secret-sources"),
  sso: () => import("./sso"),
  sync: () => import("./sync"),
  tailscale: () => import("./tailscale"),
  "remote-desktop": () => import("./remote-desktop"),
  "host-status": () => import("./host-status"),
  "import-export": () => import("./import-export"),
  opkssh: () => import("./opkssh"),
  telemetry: () => import("./telemetry"),
  tunnels: () => import("./tunnels"),
  vault: () => import("./vault"),
  totp: () => import("./totp"),
  "wake-on-lan": () => import("./wake-on-lan"),
  warpgate: () => import("./warpgate"),
  webauthn: () => import("./webauthn"),
  "web-endpoint": () => import("./web-endpoint"),
};

export function hasFeatureFrontend(id: string): boolean {
  return Object.hasOwn(FEATURE_FRONTENDS, id);
}

export function importFeatureFrontend(id: string): Promise<FrontendModule> {
  const load = FEATURE_FRONTENDS[id];
  if (!load) return Promise.reject(new Error(`No built-in feature ${id}`));
  return load();
}
