import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, table and host settings the Wake-on-LAN plugin had. */
export const manifest: PluginManifest = {
  id: "wake-on-lan",
  name: "Wake-on-LAN",
  version: "1.4.1",
  description: "Wake a host that is off with a Wake-on-LAN packet.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/wake-on-lan",
  video: "https://www.youtube.com/watch?v=m_nqlN76Mew",
  category: "Networking",
  icon: "Zap",
  features: [
    "Wake a host from its menu, or on its own before you connect",
    "Send from the Termix server or through another SSH host",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "credentials:use",
    "db:own",
    "hosts:read",
    "kv:own",
    "network:broadcast",
    "secrets:own",
    "ssh:connect",
    "users:impersonate",
  ],
  sandbox: {
    registry: ["wake-on-lan.hostImportNormalizer"],
  },
  provides: [
    {
      service: "wake-on-lan.send",
      version: "1.0.0",
      permission: "wake-on-lan.send",
    },
  ],
  contributes: {
    permissions: [
      {
        name: "send",
        titleKey: "permissions.send.title",
        descriptionKey: "permissions.send.description",
        defaultRoles: ["admin", "user"],
      },
    ],
    settings: {
      host: {
        editorGroup: "top",
        editorOrder: 90,
        // Drawn in the host form's network settings, not as its own tab.
        fields: [
          {
            key: "macAddress",
            type: "string",
            labelKey: "settings.host.macAddress.label",
            defaultable: false,
            hidden: true,
          },
          {
            key: "broadcastAddress",
            type: "string",
            labelKey: "settings.host.broadcastAddress.label",
            defaultable: false,
            hidden: true,
          },
          {
            key: "wakeThrough",
            type: "string",
            labelKey: "settings.host.wakeThrough.label",
            defaultable: false,
            hidden: true,
          },
          {
            key: "wakeOnConnect",
            type: "boolean",
            labelKey: "settings.host.wakeOnConnect.label",
            default: false,
            defaultable: false,
            hidden: true,
          },
          {
            // Carried over from 26.12, the form doesn't show it.
            key: "port",
            type: "number",
            labelKey: "settings.host.port.label",
            default: 9,
            min: 1,
            max: 65535,
            defaultable: false,
            hidden: true,
          },
        ],
      },
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
