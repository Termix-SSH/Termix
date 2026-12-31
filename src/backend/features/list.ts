/**
 * The one list of features built into core. Core may name these ids; any
 * other plugin id stays out of core code (scripts/check-plugin-ids.cjs).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginManifest } from "../plugins/manifest.js";
import type { FeatureMigrations } from "./migrations.js";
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
import { manifest as savedWorkspaces } from "./saved-workspaces/manifest.js";
import { migrations as savedWorkspacesMigrations } from "./saved-workspaces/migrations.js";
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

export interface BuiltInFeature {
  manifest: PluginManifest;
  migrations?: FeatureMigrations;
  /** Turns itself off when its plugin was off or missing before the upgrade. */
  keepsPluginOff?: boolean;
}

/** In start order. The code of each one is in modules.ts. */
export const BUILT_IN_FEATURES: readonly BuiltInFeature[] = [
  {
    manifest: acmeSsl,
    keepsPluginOff: true,
  },
  // First, so no session starts before it can be recorded.
  {
    manifest: sessionRecording,
    migrations: sessionRecordingMigrations,
    keepsPluginOff: true,
  },
  {
    manifest: alerts,
    migrations: alertsMigrations,
  },
  {
    manifest: auditTools,
    keepsPluginOff: true,
  },
  {
    manifest: classicLayout,
  },
  {
    manifest: classicThemes,
  },
  {
    manifest: cloudProviders,
    migrations: cloudProvidersMigrations,
  },
  {
    manifest: docker,
    migrations: dockerMigrations,
  },
  {
    manifest: fileManager,
    migrations: fileManagerMigrations,
  },
  {
    manifest: homepage,
    migrations: homepageMigrations,
  },
  {
    manifest: hostMetrics,
    migrations: hostMetricsMigrations,
  },
  {
    manifest: hostStatus,
    migrations: hostStatusMigrations,
  },
  {
    manifest: importExport,
  },
  {
    manifest: ldap,
    migrations: ldapMigrations,
    keepsPluginOff: true,
  },
  {
    manifest: loginSecurity,
    keepsPluginOff: true,
  },
  {
    manifest: opkssh,
    migrations: opksshMigrations,
  },
  {
    manifest: proxmox,
    migrations: proxmoxMigrations,
  },
  {
    manifest: remoteDesktop,
  },
  {
    manifest: savedWorkspaces,
    migrations: savedWorkspacesMigrations,
  },
  {
    manifest: secretSources,
    migrations: secretSourcesMigrations,
  },
  {
    manifest: serial,
  },
  {
    manifest: sessionSharing,
    migrations: sessionSharingMigrations,
    keepsPluginOff: true,
  },
  {
    manifest: snippets,
    migrations: snippetsMigrations,
  },
  {
    manifest: sso,
    migrations: ssoMigrations,
    keepsPluginOff: true,
  },
  {
    manifest: sshTerminal,
    migrations: sshTerminalMigrations,
  },
  {
    manifest: stepCa,
    migrations: stepCaMigrations,
  },
  {
    manifest: sync,
    migrations: syncMigrations,
    keepsPluginOff: true,
  },
  {
    manifest: tailscale,
  },
  {
    manifest: telemetry,
    keepsPluginOff: true,
  },
  {
    manifest: totp,
    migrations: totpMigrations,
  },
  {
    manifest: tunnels,
    migrations: tunnelsMigrations,
  },
  {
    manifest: vault,
    migrations: vaultMigrations,
  },
  {
    manifest: wakeOnLan,
    migrations: wakeOnLanMigrations,
  },
  {
    manifest: warpgate,
  },
  {
    manifest: webauthn,
    migrations: webauthnMigrations,
  },
  {
    manifest: webEndpoint,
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
