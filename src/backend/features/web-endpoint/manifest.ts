import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version, host settings and permission the Web Endpoint plugin had. */
export const manifest: PluginManifest = {
  id: "web-endpoint",
  name: "Web pages",
  version: "1.3.1",
  description:
    "Open a page a host serves, like a router, NAS or iDRAC, in a tab over SSH.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/web-endpoint",
  video: "https://www.youtube.com/watch?v=gY6liAeScYQ",
  category: "Networking",
  icon: "Globe",
  features: [
    "Open a host's web pages in a tab, over its SSH connection",
    "The page never sees your Termix login",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "hosts:read",
    "credentials:use",
    "ssh:connect",
    "network:serve",
    "network:sockets",
    "desktop:window",
    "notify:send",
    "ui:surface",
    "kv:own",
  ],
  sandbox: {
    registry: ["web-endpoint.hostImportNormalizer"],
  },
  contributes: {
    tabs: [
      {
        id: "web-endpoint",
        titleKey: "webPages.title",
        icon: "Globe",
        openFrom: ["host-context-menu"],
      },
    ],
    permissions: [
      {
        name: "use",
        titleKey: "permissions.use.title",
        descriptionKey: "permissions.use.description",
        defaultRoles: ["admin", "user"],
      },
    ],
    settings: {
      host: {
        enableKey: "enableWebUi",
        enableLabelKey: "settings.host.enable.label",
        enableDescriptionKey: "settings.host.enable.description",
        fields: [
          {
            key: "webUiConfig",
            type: "json",
            labelKey: "webPages.title",
            requires: "enableWebUi",
            defaultable: false,
          },
        ],
      },
      admin: [
        {
          key: "allowServerTargets",
          type: "boolean",
          labelKey: "settings.admin.allowServerTargets.label",
          descriptionKey: "settings.admin.allowServerTargets.description",
          default: false,
        },
      ],
    },
  },
};
