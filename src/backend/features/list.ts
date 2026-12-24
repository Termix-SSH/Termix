/**
 * The one list of features built into core. Core may name these ids; any
 * other plugin id stays out of core code (scripts/check-plugin-ids.cjs).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BuiltInFeature } from "./types.js";
import { manifest as acmeSsl } from "./acme-ssl/manifest.js";
import { manifest as alerts } from "./alerts/manifest.js";
import { migrations as alertsMigrations } from "./alerts/migrations.js";
import { manifest as auditTools } from "./audit-tools/manifest.js";
import { manifest as cloudProviders } from "./cloud-providers/manifest.js";
import { migrations as cloudProvidersMigrations } from "./cloud-providers/migrations.js";
import { manifest as docker } from "./docker/manifest.js";
import { migrations as dockerMigrations } from "./docker/migrations.js";
import { manifest as classicLayout } from "./classic-layout/manifest.js";
import { manifest as classicThemes } from "./classic-themes/manifest.js";
import { manifest as fileManager } from "./file-manager/manifest.js";
import { migrations as fileManagerMigrations } from "./file-manager/migrations.js";
import { manifest as homepage } from "./homepage/manifest.js";
import { migrations as homepageMigrations } from "./homepage/migrations.js";
import { manifest as hostMetrics } from "./host-metrics/manifest.js";
import { migrations as hostMetricsMigrations } from "./host-metrics/migrations.js";
import { manifest as hostStatus } from "./host-status/manifest.js";
import { migrations as hostStatusMigrations } from "./host-status/migrations.js";
import { manifest as importExport } from "./import-export/manifest.js";
import { manifest as ldap } from "./ldap/manifest.js";
import { migrations as ldapMigrations } from "./ldap/migrations.js";
import { manifest as loginSecurity } from "./login-security/manifest.js";
import { manifest as opkssh } from "./opkssh/manifest.js";
import { migrations as opksshMigrations } from "./opkssh/migrations.js";
import { manifest as proxmox } from "./proxmox/manifest.js";
import { migrations as proxmoxMigrations } from "./proxmox/migrations.js";
import { manifest as remoteDesktop } from "./remote-desktop/manifest.js";
import { manifest as secretSources } from "./secret-sources/manifest.js";
import { migrations as secretSourcesMigrations } from "./secret-sources/migrations.js";
import { manifest as serial } from "./serial/manifest.js";
import { manifest as sessionRecording } from "./session-recording/manifest.js";
import { migrations as sessionRecordingMigrations } from "./session-recording/migrations.js";
import { manifest as sessionSharing } from "./session-sharing/manifest.js";
import { migrations as sessionSharingMigrations } from "./session-sharing/migrations.js";
import { manifest as snippets } from "./snippets/manifest.js";
import { migrations as snippetsMigrations } from "./snippets/migrations.js";
import { manifest as sso } from "./sso/manifest.js";
import { migrations as ssoMigrations } from "./sso/migrations.js";
import { manifest as sync } from "./sync/manifest.js";
import { migrations as syncMigrations } from "./sync/migrations.js";
import { manifest as sshTerminal } from "./ssh-terminal/manifest.js";
import { manifest as stepCa } from "./step-ca/manifest.js";
import { migrations as stepCaMigrations } from "./step-ca/migrations.js";
import { migrations as sshTerminalMigrations } from "./ssh-terminal/migrations.js";
import { manifest as tailscale } from "./tailscale/manifest.js";
import { manifest as telemetry } from "./telemetry/manifest.js";
import { manifest as totp } from "./totp/manifest.js";
import { migrations as totpMigrations } from "./totp/migrations.js";
import { manifest as vault } from "./vault/manifest.js";
import { migrations as vaultMigrations } from "./vault/migrations.js";
import { manifest as wakeOnLan } from "./wake-on-lan/manifest.js";
import { migrations as wakeOnLanMigrations } from "./wake-on-lan/migrations.js";
import { manifest as warpgate } from "./warpgate/manifest.js";
import { manifest as webEndpoint } from "./web-endpoint/manifest.js";
import { manifest as webauthn } from "./webauthn/manifest.js";
import { migrations as webauthnMigrations } from "./webauthn/migrations.js";

import { manifest as tunnels } from "./tunnels/manifest.js";
import { migrations as tunnelsMigrations } from "./tunnels/migrations.js";

export const BUILT_IN_FEATURES: readonly BuiltInFeature[] = [
  {
    manifest: acmeSsl,
    load: () => import("./acme-ssl/index.js"),
    keepsPluginOff: true,
  },
  // First, so no session starts before it can be recorded.
  {
    manifest: sessionRecording,
    migrations: sessionRecordingMigrations,
    load: () => import("./session-recording/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: alerts,
    migrations: alertsMigrations,
    load: () => import("./alerts/index.js"),
  },
  {
    manifest: auditTools,
    load: () => import("./audit-tools/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: classicLayout,
    load: () => import("./classic-layout/index.js"),
  },
  {
    manifest: classicThemes,
    load: () => import("./classic-themes/index.js"),
  },
  {
    manifest: cloudProviders,
    migrations: cloudProvidersMigrations,
    load: () => import("./cloud-providers/index.js"),
  },
  {
    manifest: docker,
    migrations: dockerMigrations,
    load: () => import("./docker/index.js"),
  },
  {
    manifest: fileManager,
    migrations: fileManagerMigrations,
    load: () => import("./file-manager/index.js"),
  },
  {
    manifest: homepage,
    migrations: homepageMigrations,
    load: () => import("./homepage/index.js"),
  },
  {
    manifest: hostMetrics,
    migrations: hostMetricsMigrations,
    load: () => import("./host-metrics/index.js"),
  },
  {
    manifest: hostStatus,
    migrations: hostStatusMigrations,
    load: () => import("./host-status/index.js"),
  },
  {
    manifest: importExport,
    load: () => import("./import-export/index.js"),
  },
  {
    manifest: ldap,
    migrations: ldapMigrations,
    load: () => import("./ldap/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: loginSecurity,
    load: () => import("./login-security/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: opkssh,
    migrations: opksshMigrations,
    load: () => import("./opkssh/index.js"),
  },
  {
    manifest: proxmox,
    migrations: proxmoxMigrations,
    load: () => import("./proxmox/index.js"),
  },
  {
    manifest: remoteDesktop,
    load: () => import("./remote-desktop/index.js"),
  },
  {
    manifest: secretSources,
    migrations: secretSourcesMigrations,
    load: () => import("./secret-sources/index.js"),
  },
  {
    manifest: serial,
    load: () => import("./serial/index.js"),
  },
  {
    manifest: sessionSharing,
    migrations: sessionSharingMigrations,
    load: () => import("./session-sharing/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: snippets,
    migrations: snippetsMigrations,
    load: () => import("./snippets/index.js"),
  },
  {
    manifest: sso,
    migrations: ssoMigrations,
    load: () => import("./sso/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: sshTerminal,
    migrations: sshTerminalMigrations,
    load: () => import("./ssh-terminal/index.js"),
  },
  {
    manifest: stepCa,
    migrations: stepCaMigrations,
    load: () => import("./step-ca/index.js"),
  },
  {
    manifest: sync,
    migrations: syncMigrations,
    load: () => import("./sync/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: tailscale,
    load: () => import("./tailscale/index.js"),
  },
  {
    manifest: telemetry,
    load: () => import("./telemetry/index.js"),
    keepsPluginOff: true,
  },
  {
    manifest: totp,
    migrations: totpMigrations,
    load: () => import("./totp/index.js"),
  },
  {
    manifest: tunnels,
    migrations: tunnelsMigrations,
    load: () => import("./tunnels/index.js"),
  },
  {
    manifest: vault,
    migrations: vaultMigrations,
    load: () => import("./vault/index.js"),
  },
  {
    manifest: wakeOnLan,
    migrations: wakeOnLanMigrations,
    load: () => import("./wake-on-lan/index.js"),
  },
  {
    manifest: warpgate,
    load: () => import("./warpgate/index.js"),
  },
  {
    manifest: webauthn,
    migrations: webauthnMigrations,
    load: () => import("./webauthn/index.js"),
  },
  {
    manifest: webEndpoint,
    load: () => import("./web-endpoint/index.js"),
  },
];

const BUILT_IN_FEATURE_IDS: ReadonlySet<string> = new Set(
  BUILT_IN_FEATURES.map((feature) => feature.manifest.id),
);

export function isBuiltInFeatureId(id: string | null | undefined): boolean {
  return !!id && BUILT_IN_FEATURE_IDS.has(id);
}

export function getBuiltInFeature(id: string): BuiltInFeature | undefined {
  return BUILT_IN_FEATURES.find((feature) => feature.manifest.id === id);
}

/**
 * Where a feature's code sits. Nothing is ever served from here: built-in
 * features have no plugin assets.
 */
export function builtInFeatureDir(id: string): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), id);
}
