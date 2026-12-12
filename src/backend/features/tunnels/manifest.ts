import type { PluginManifest } from "../../plugins/manifest.js";
export const manifest: PluginManifest = {
  id: "tunnels",
  name: "Tunnels",
  version: "1.5.1",
  description:
    "SSH port forwarding, X11 apps and client tunnels from the desktop app.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/tunnels",
  video: "https://www.youtube.com/watch?v=wsNlAZA0mlw",
  category: "Networking",
  icon: "ArrowLeftRight",
  features: [
    "Local, remote and dynamic SOCKS5 forwarding",
    "Reconnects on its own when a tunnel drops",
    "Start tunnels on boot",
    "Route a tunnel through a second host",
    "Client tunnels on your own computer from the desktop app, with presets you can save to the server",
    "A tunnels dashboard card",
    "Run graphical programs on a host with X11 forwarding and see their windows on your computer",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "hosts:read",
    "credentials:use",
    "ssh:connect",
    "db:own",
    "network:serve",
    "ui:surface",
    "users:impersonate",
    "db:core-refs",
    "desktop:local",
    "secrets:own",
    "notify:send",
    "operations:provide",
    "network:sockets",
  ],
  provides: [
    {
      service: "tunnels.access",
      version: "1.0.0",
      permission: "tunnels.use",
    },
  ],
  contributes: {
    tabs: [
      {
        id: "tunnel",
        titleKey: "nav.tunnels",
        icon: "ArrowLeftRight",
        openFrom: ["host-context-menu"],
      },
    ],
    panels: [
      {
        id: "port-forwarding",
        titleKey: "nav.portForwarding",
        icon: "Network",
      },
    ],
    actions: [
      {
        id: "tunnels.statuses",
        titleKey: "nav.tunnels",
        handler: "statuses",
        permission: "tunnels.use",
      },
      {
        id: "tunnels.open",
        titleKey: "nav.tunnels",
        handler: "open",
        permission: "tunnels.use",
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
        enableKey: "enableTunnel",
        enableLabelKey: "settings.host.enable.label",
        enableDescriptionKey: "settings.host.enable.description",
        fields: [
          {
            key: "tunnelConnections",
            labelKey: "hosts.tabTunnels",
            type: "custom",
            component: "tunnelConnections",
            requires: "enableTunnel",
            defaultable: false,
            hidden: true,
          },
        ],
      },
      admin: [
        {
          key: "x11Display",
          type: "string",
          labelKey: "settings.admin.x11Display.label",
          descriptionKey: "settings.admin.x11Display.description",
          placeholderKey: "settings.admin.x11Display.placeholder",
        },
      ],
    },
    hostCapability: {
      key: "enableTunnel",
      labelKey: "hosts.tabTunnels",
      editorTab: "general",
    },
    uiPresets: {
      simple: {
        viewMode: "grid",
        density: "comfortable",
      },
      balanced: {
        viewMode: "grid",
        density: "comfortable",
      },
      advanced: {
        viewMode: "list",
        density: "compact",
      },
    },
    uses: [
      "homepage.widgets", // plugin-id-ok: shared widget extension
    ],
    dashboardCards: [
      {
        id: "tunnels",
        titleKey: "nav.tunnels",
        icon: "Network",
      },
    ],
    operations: {
      actions: [
        {
          id: "tunnels.list",
          titleKey: "operations.list.title",
          scope: "server",
          risk: "read",
          permission: "use",
          surfaces: {
            assistant: true,
            mcp: true,
            palette: false,
          },
        },
        {
          id: "tunnels.down",
          titleKey: "operations.down.title",
          scope: "server",
          risk: "read",
          permission: "use",
          surfaces: {
            palette: false,
          },
        },
        {
          id: "tunnels.connect",
          titleKey: "operations.connect.title",
          icon: "Plug",
          scope: "server",
          risk: "change",
          permission: "use",
          dryRun: "describe",
          undo: "tunnels.disconnect",
          idempotent: true,
          inputs: [
            {
              key: "name",
              type: "select",
              labelKey: "operations.name",
              required: true,
              optionsFrom: "tunnels.list",
            },
          ],
          surfaces: {
            assistant: true,
            mcp: true,
          },
        },
        {
          id: "tunnels.disconnect",
          titleKey: "operations.disconnect.title",
          icon: "Unplug",
          scope: "server",
          risk: "change",
          permission: "use",
          dryRun: "describe",
          undo: "tunnels.connect",
          idempotent: true,
          inputs: [
            {
              key: "name",
              type: "select",
              labelKey: "operations.name",
              required: true,
              optionsFrom: "tunnels.list",
            },
          ],
          surfaces: {
            assistant: true,
            mcp: true,
          },
        },
      ],
      resources: [
        {
          id: "tunnels.tunnel",
          titleKey: "operations.tunnel.title",
          icon: "Network",
          list: "tunnels.list",
          key: "name",
          name: "name",
          status: "status",
          tab: "tunnel",
          columns: [
            {
              key: "reason",
              titleKey: "operations.tunnel.reason",
            },
          ],
        },
      ],
      events: [
        {
          id: "tunnels.tunnel-down",
          titleKey: "operations.events.down",
          severity: "warning",
          scope: "host",
        },
        {
          id: "tunnels.tunnel-up",
          titleKey: "operations.events.up",
          severity: "info",
          scope: "host",
        },
      ],
      signals: [
        {
          id: "tunnels.down",
          titleKey: "operations.down.title",
          read: "tunnels.down",
          scope: "server",
          kind: "count",
          refreshSec: 60,
          fix: "tunnels.connect",
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
