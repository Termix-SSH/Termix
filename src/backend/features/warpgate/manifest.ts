import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, settings and contributions the Warpgate plugin had. */
export const manifest: PluginManifest = {
  id: "warpgate",
  name: "Warpgate",
  version: "1.1.0",
  description: "Connect to hosts through a Warpgate SSH bastion.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/warpgate",
  video: "https://www.youtube.com/watch?v=m5pBuBA-3ig",
  category: "Access & Security",
  icon: "DoorOpen",
  features: [
    "Warpgate's browser approval shows as a sign in dialog",
    "Your saved password is sent to Warpgate for you",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: ["auth:provide"],
  sandbox: {
    registry: ["warpgate.hostImportNormalizer"],
  },
  contributes: {
    auth: {
      keyboardInteractive: ["warpgate"],
    },
    settings: {
      host: {
        editorGroup: "ssh",
        editorOrder: 95,
        fields: [
          {
            key: "useWarpgate",
            type: "boolean",
            labelKey: "settings.host.useWarpgate.label",
            descriptionKey: "settings.host.useWarpgate.description",
            default: false,
            // Drawn in the host editor's sign in card, not as its own tab.
            hidden: true,
          },
        ],
      },
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
