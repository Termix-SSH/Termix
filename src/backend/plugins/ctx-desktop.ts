import crypto from "node:crypto";
import type {
  PluginContext,
  PluginExternalClientRequest,
  PluginOpenIsolatedWindowRequest,
  PluginViewGrantRequest,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import {
  isElectronIpcAvailable,
  requestFromElectronMain,
} from "../utils/electron-ipc-bridge.js";
import type { createAuditCall } from "./audit-calls.js";
import { createPluginDesktopLocal } from "./ctx-desktop-local.js";
import { guarded } from "./ctx-guard.js";
import type { DisposableBag } from "./disposables.js";
import { grantPageView } from "./web-view-grants.js";

export function createPluginDesktop({
  manifest,
  bag,
  audit,
}: {
  manifest: PluginManifest;
  bag: DisposableBag;
  audit: ReturnType<typeof createAuditCall>;
}): PluginContext["desktop"] {
  const pluginId = manifest.id;
  const openIsolatedWindow = guarded(
    manifest,
    "desktop:window",
    async (request: PluginOpenIsolatedWindowRequest) => {
      if (!isElectronIpcAvailable()) {
        throw new Error(
          `Plugin ${pluginId} tried to open an isolated window outside the desktop app`,
        );
      }
      return requestFromElectronMain<{ success: true }>(
        "open-isolated-window",
        { ...request, partition: isolatedPartition(pluginId, request) },
      );
    },
    {
      action: "desktop_open_isolated_window",
      details: () => "opened an isolated Electron window",
    },
  );

  const grantView = guarded(
    manifest,
    "desktop:window",
    (request: PluginViewGrantRequest) => grantPageView(pluginId, request),
    {
      action: "desktop_grant_view",
      details: () => "let its frames show a page",
    },
  );

  const launchExternalClient = guarded(
    manifest,
    "desktop:window",
    async (request: PluginExternalClientRequest) => {
      if (!isElectronIpcAvailable()) {
        throw new Error(
          `Plugin ${pluginId} tried to open an external client outside the desktop app`,
        );
      }
      return requestFromElectronMain<{ success: boolean; error?: string }>(
        "launch-external-client",
        request,
      );
    },
    {
      action: "desktop_launch_external_client",
      details: () => "opened an external client",
    },
  );

  return {
    openIsolatedWindow: (request) => openIsolatedWindow(request),
    launchExternalClient: (request) => launchExternalClient(request),
    grantView: (request) => grantView(request),
    available: (() =>
      isElectronIpcAvailable()) as unknown as PluginContext["desktop"]["available"],
    local: createPluginDesktopLocal({ manifest, bag, audit }),
  };
}

/**
 * A plugin's partition is only a label. The real session name comes from the
 * plugin id and that label, so a plugin can never name the app's own session
 * or another plugin's.
 */
function isolatedPartition(
  pluginId: string,
  request: PluginOpenIsolatedWindowRequest,
): string | undefined {
  const label = request.partition;
  if (typeof label !== "string" || !label) return undefined;
  const hash = crypto
    .createHash("sha256")
    .update(`${pluginId}:${label}`)
    .digest("hex");
  return `plugin-window-${hash}`;
}
