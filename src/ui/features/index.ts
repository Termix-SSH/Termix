import type { FrontendModule } from "@termix-ssh/plugin-sdk/frontend";

/**
 * Frontends of the features built into core, by their old plugin id. Each
 * loads on demand and registers through the same app the plugins get.
 */
const FEATURE_FRONTENDS: Record<string, () => Promise<FrontendModule>> = {
  alerts: () => import("./alerts"),
  "classic-layout": () => import("./classic-layout"),
  "classic-themes": () => import("./classic-themes"),
  docker: () => import("./docker"),
  "host-metrics": () => import("./host-metrics"),
  "file-manager": () => import("./file-manager"),
  homepage: () => import("./homepage"),
  snippets: () => import("./snippets"),
  "ssh-terminal": () => import("./ssh-terminal"),
  sso: () => import("./sso"),
  sync: () => import("./sync"),
  "remote-desktop": () => import("./remote-desktop"),
  "host-status": () => import("./host-status"),
  "import-export": () => import("./import-export"),
  telemetry: () => import("./telemetry"),
  tunnels: () => import("./tunnels"),
  totp: () => import("./totp"),
  webauthn: () => import("./webauthn"),
};

export function hasFeatureFrontend(id: string): boolean {
  return Object.hasOwn(FEATURE_FRONTENDS, id);
}

export function importFeatureFrontend(id: string): Promise<FrontendModule> {
  const load = FEATURE_FRONTENDS[id];
  if (!load) return Promise.reject(new Error(`No built-in feature ${id}`));
  return load();
}
