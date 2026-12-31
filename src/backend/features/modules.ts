/** The code of each built-in feature, imported only when the feature starts. */

import type { BuiltInFeatureModule } from "./types.js";

export const FEATURE_MODULES: Readonly<
  Record<string, () => Promise<BuiltInFeatureModule>>
> = {
  "acme-ssl": () => import("./acme-ssl/index.js"),
  alerts: () => import("./alerts/index.js"),
  "audit-tools": () => import("./audit-tools/index.js"),
  "classic-layout": () => import("./classic-layout/index.js"),
  "classic-themes": () => import("./classic-themes/index.js"),
  "cloud-providers": () => import("./cloud-providers/index.js"),
  docker: () => import("./docker/index.js"),
  "file-manager": () => import("./file-manager/index.js"),
  homepage: () => import("./homepage/index.js"),
  "host-metrics": () => import("./host-metrics/index.js"),
  "host-status": () => import("./host-status/index.js"),
  "import-export": () => import("./import-export/index.js"),
  ldap: () => import("./ldap/index.js"),
  "login-security": () => import("./login-security/index.js"),
  opkssh: () => import("./opkssh/index.js"),
  proxmox: () => import("./proxmox/index.js"),
  "remote-desktop": () => import("./remote-desktop/index.js"),
  "saved-workspaces": () => import("./saved-workspaces/index.js"),
  "secret-sources": () => import("./secret-sources/index.js"),
  serial: () => import("./serial/index.js"),
  "session-recording": () => import("./session-recording/index.js"),
  "session-sharing": () => import("./session-sharing/index.js"),
  snippets: () => import("./snippets/index.js"),
  "ssh-terminal": () => import("./ssh-terminal/index.js"),
  sso: () => import("./sso/index.js"),
  "step-ca": () => import("./step-ca/index.js"),
  sync: () => import("./sync/index.js"),
  tailscale: () => import("./tailscale/index.js"),
  telemetry: () => import("./telemetry/index.js"),
  totp: () => import("./totp/index.js"),
  tunnels: () => import("./tunnels/index.js"),
  vault: () => import("./vault/index.js"),
  "wake-on-lan": () => import("./wake-on-lan/index.js"),
  warpgate: () => import("./warpgate/index.js"),
  "web-endpoint": () => import("./web-endpoint/index.js"),
  webauthn: () => import("./webauthn/index.js"),
};
