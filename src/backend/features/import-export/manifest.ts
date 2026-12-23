import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Import and Export plugin had. */
export const manifest: PluginManifest = {
  id: "import-export",
  name: "Import and Export",
  version: "1.3.1",
  description:
    "Import hosts from Termix, SSH config and other apps, and export them to share or back up.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/import-export",
  video: "https://www.youtube.com/watch?v=AIx-FIgnEkU",
  category: "Productivity",
  icon: "ArrowDownUp",
  features: [
    "Import hosts from a Termix JSON file",
    "Import hosts from an SSH config file",
    "Import from Termius, MobaXterm, PuTTY, SecureCRT, mRemoteNG, Royal TS, Remmina, Tabby and Asbru, with folders and jump hosts",
    "Skip or overwrite hosts that already exist",
    "Export all or some hosts and pick which fields to include",
    "Share an export without any passwords or keys",
    "Export as an SSH config, with key files when you ask for them",
  ],
  env: [],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "network:serve",
    "hosts:read",
    "hosts:write",
    "hosts:export",
    "credentials:write",
    "ui:surface",
    "operations:provide",
    "kv:own",
    "secrets:own",
    "notify:send",
    "users:impersonate",
  ],
  platforms: ["linux", "win32", "darwin"],
  requires: [
    {
      service: "object-storage.files", // plugin-id-ok: optional service the Object Storage plugin provides
      versionRange: "^1.0.0",
      optional: true,
    },
  ],
  sandbox: {
    schedules: [
      {
        id: "backups",
        every: 60000,
      },
    ],
  },
  contributes: {
    permissions: [
      {
        name: "use",
        titleKey: "permissions.use.title",
        descriptionKey: "permissions.use.description",
        defaultRoles: ["user"],
      },
    ],
    http: {
      legacyRedirects: [
        {
          from: "/host/bulk-import",
          to: "/bulk-import",
        },
        {
          from: "/host/ssh-config-import",
          to: "/ssh-config-import",
        },
        {
          from: "/host/db/hosts/export",
          to: "/export",
        },
        {
          from: "/host/db/host",
          to: "/db/host",
        },
      ],
    },
    operations: {
      actions: [
        {
          id: "import-export.export",
          titleKey: "operations.export.title",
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
          id: "import-export.ssh-config-import",
          titleKey: "operations.sshImport.title",
          icon: "FileInput",
          scope: "server",
          risk: "change",
          permission: "use",
          inputs: [
            {
              key: "content",
              type: "string",
              labelKey: "operations.content",
              required: true,
            },
            {
              key: "overwrite",
              type: "boolean",
              labelKey: "operations.overwrite",
            },
          ],
          surfaces: {
            assistant: false,
            mcp: false,
            palette: false,
          },
        },
      ],
    },
  },
};
