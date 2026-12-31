import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version, host settings and permission the Proxmox plugin had. */
export const manifest: PluginManifest = {
  id: "proxmox",
  name: "Proxmox",
  version: "1.5.0",
  description:
    "Import Proxmox VE guests as hosts, keep them in sync, start and stop them and open their console.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/proxmox",
  video: "https://www.youtube.com/watch?v=6nToeUHcdSw",
  category: "Infrastructure",
  icon: "Server",
  features: [
    "Import VMs and containers as hosts and keep them in sync",
    "Start, shut down, reboot and stop guests",
    "Open a VM's screen or a container's shell",
  ],
  engine: {
    termix: ">=26.12.1-0",
    api: "^2.7.0",
  },
  capabilities: [
    "hosts:read",
    "hosts:write",
    "credentials:use",
    "credentials:read",
    "ssh:connect",
    "db:own",
    "network:serve",
    "ui:surface",
    "kv:own",
    "users:impersonate",
  ],
  contributes: {
    tabs: [
      {
        id: "proxmox",
        titleKey: "guests.title",
        icon: "Server",
        openFrom: ["host-context-menu", "palette"],
      },
      {
        id: "proxmox-console",
        titleKey: "console",
        icon: "Terminal",
        openFrom: [],
      },
      {
        id: "proxmox-screen",
        titleKey: "console",
        icon: "Monitor",
        openFrom: [],
      },
    ],
    permissions: [
      {
        name: "guests",
        titleKey: "permissions.guests.title",
        descriptionKey: "permissions.guests.description",
        defaultRoles: ["admin", "user"],
      },
    ],
    settings: {
      host: {
        enableKey: "enableProxmox",
        enableLabelKey: "settings.host.enable.label",
        enableDescriptionKey: "settings.host.enable.description",
        fields: [
          {
            // On a guest: which one it is. On a node: what 26.12 synced with.
            key: "proxmoxConfig",
            type: "json",
            labelKey: "guests.title",
            hidden: true,
            defaultable: false,
          },
        ],
      },
    },
  },
};
