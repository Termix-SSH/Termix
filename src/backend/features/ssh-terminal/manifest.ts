import type { PluginManifest } from "../../plugins/manifest.js";
import { terminalSettings } from "./manifest-settings.js";
import { terminalOperations } from "./manifest-operations.js";

/** Same id, version and contributions the SSH Terminal plugin had. */
export const manifest: PluginManifest = {
  id: "ssh-terminal",
  name: "SSH Terminal",
  version: "1.6.1",
  description:
    "SSH terminal sessions with tabs, split screen, history, macros and a local terminal in the desktop app.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/ssh-terminal",
  video: "https://www.youtube.com/watch?v=A8mSVayxS7o",
  category: "Terminal",
  icon: "SquareTerminal",
  features: [
    "Tabs and split screen",
    "Jump hosts and host key verification",
    "Cloudflare Tunnel (Zero Trust) support",
    "Sessions stay alive after a disconnect and reconnect on their own",
    "Tmux and Mosh support",
    "Themes, fonts and syntax highlighting",
    "A toolbar with live stats and quick links to the host's other tools",
    "Command history with autocomplete",
    "Macros that automate logins and prompts",
    "Broadcast typing and commands to several terminals at once",
    "Alerts when output matches, a job goes quiet or a background tab has news",
    "Search all open terminals, and save or copy their output",
    "Fix a garbled terminal and send keys that are hard to type",
    "A local terminal in the desktop app",
  ],
  env: [
    {
      name: "TERMIX_IMAGE_STORAGE_MODE",
      description:
        "Where pasted terminal images go: auto, local or remote. Only used until an admin saves the setting.",
    },
    {
      name: "TERMIX_IMAGE_DIR",
      description: "Folder on the Termix server for local image storage.",
      default: "DATA_DIR/termix-image-v0",
    },
    {
      name: "TERMIX_IMAGE_HOST_PATH",
      description:
        "The same folder as the host sees it, for agents that read images.",
      default: "/tmp/termix-image-v0",
    },
    {
      name: "TERMIX_IMAGE_TTL_MS",
      description: "How long an image is kept, in milliseconds.",
      default: "3600000",
    },
    {
      name: "TERMIX_MAX_IMAGE_COUNT",
      description: "Most images kept at once.",
      default: "100",
    },
    {
      name: "TERMIX_MAX_IMAGE_STORAGE_BYTES",
      description: "Most bytes of images kept at once.",
      default: "5368709120",
    },
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.7.0",
  },
  capabilities: [
    "hosts:read",
    "credentials:use",
    "credentials:read",
    "ssh:connect",
    "ssh:transport",
    "network:serve",
    "db:own",
    "events:core",
    "ui:surface",
    "desktop:local",
    "notify:send",
    "operations:provide",
    "network:sockets",
    "files:own",
  ],
  sandbox: {
    schedules: [
      {
        id: "cloudflare-refresh",
        every: 60000,
      },
    ],
    registry: [
      "ssh-terminal.hostImportNormalizer",
      "ssh-terminal.hostPayloadLegacy",
    ],
  },
  provides: [
    {
      service: "sessions.live",
      version: "1.1.0",
      permission: "ssh-terminal.sessions",
      names: ["ssh"],
    },
    {
      service: "terminal.history",
      version: "1.0.0",
      permission: "ssh-terminal.history",
    },
  ],
  requires: [
    {
      service: "tmux.sessions",
      versionRange: "^2.0.0",
      optional: true,
    },
    {
      service: "sessions.sharing",
      versionRange: "^1.0.0",
      optional: true,
    },
    {
      service: "recordings.writer",
      versionRange: "^1.0.0",
      optional: true,
    },
  ],
  contributes: {
    guest: true,
    tabs: [
      {
        id: "terminal",
        titleKey: "nav.terminal",
        icon: "SquareTerminal",
        openFrom: ["host-context-menu", "palette"],
      },
      {
        id: "local-terminal",
        titleKey: "nav.localTerminal",
        icon: "Laptop",
        openFrom: ["rail", "palette"],
      },
    ],
    panels: [
      {
        id: "history",
        titleKey: "nav.history",
        icon: "History",
      },
      {
        id: "macros",
        titleKey: "nav.macros",
        icon: "Braces",
      },
    ],
    actionSlots: [
      {
        id: "terminal.toolbar",
        accepts: ["button"],
      },
      {
        id: "terminal.toolbarStatus",
        accepts: ["component"],
      },
      {
        id: "terminal.sidePanel",
        accepts: ["component"],
      },
      {
        id: "terminal.overlay",
        accepts: ["component"],
      },
    ],
    permissions: [
      {
        name: "sessions",
        titleKey: "permissions.sessions.title",
        descriptionKey: "permissions.sessions.description",
        defaultRoles: ["admin", "user"],
      },
      {
        name: "history",
        titleKey: "permissions.history.title",
        descriptionKey: "permissions.history.description",
        defaultRoles: ["admin", "user"],
      },
      {
        name: "monitor",
        titleKey: "permissions.monitor.title",
        descriptionKey: "permissions.monitor.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: terminalSettings,
    keybindingActions: [
      {
        id: "copy",
      },
      {
        id: "paste",
      },
      {
        id: "clearConsole",
      },
      {
        id: "sendControlCode",
        params: {
          controlCode: {
            type: "string",
            required: true,
            pattern: "^[a-zA-Z]$",
          },
        },
      },
      {
        id: "sendText",
        params: {
          text: {
            type: "string",
            maxLength: 65536,
            required: true,
          },
          appendEnter: {
            type: "boolean",
          },
        },
      },
      {
        id: "openLocalTerminal",
      },
      {
        id: "toggleBroadcast",
      },
    ],
    uses: [
      "files.openEditor",
      "files.openHost",
      "session.terminalView",
      "snippets.startupCommand", // plugin-id-ok: released startup command action
    ],
    operations: terminalOperations,
    dashboardCards: [
      {
        id: "terminal-sessions",
        titleKey: "card.title",
        icon: "SquareTerminal",
      },
    ],
  },
  platforms: ["linux", "win32", "darwin"],
};
