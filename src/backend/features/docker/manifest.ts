import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Docker plugin had. */
export const manifest: PluginManifest = {
  id: "docker",
  name: "Docker",
  version: "1.5.0",
  description:
    "Manage Docker and Podman containers on your hosts over SSH, with logs, stats and a console.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/docker",
  video: "https://www.youtube.com/watch?v=CCzXPrdbGJc",
  category: "Infrastructure",
  icon: "Box",
  features: [
    "Start, stop, restart, pause and remove containers",
    "Live CPU, memory, network and disk stats",
    "Read and download container logs",
    "Open a shell inside a container",
    "Works with Docker and Podman",
    "Optional stack management for compose projects",
    "Browse, pull and remove images, and manage volumes and networks",
    "Check images for updates and update containers",
    "A dashboard card with running and stopped containers on each host",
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
    "ui:surface",
    "events:core",
    "kv:own",
    "notify:send",
    "users:impersonate",
    "operations:provide",
  ],
  sandbox: {
    schedules: [
      {
        id: "host-alerts",
        every: 120000,
      },
      {
        id: "watch",
        every: 15000,
      },
      {
        id: "pending-sweep",
        every: 60000,
      },
    ],
    events: ["host.updated", "host.deleted"],
    registry: ["docker.hostImportNormalizer"],
  },
  provides: [
    {
      service: "docker.containers",
      version: "1.0.0",
      permission: "docker.use",
    },
    {
      service: "docker.events",
      version: "1.0.0",
      permission: "docker.use",
    },
  ],
  contributes: {
    tabs: [
      {
        id: "docker",
        titleKey: "nav.docker",
        icon: "Box",
        openFrom: ["host-context-menu", "palette"],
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
        editorGroup: "ssh",
        editorOrder: 30,
        enableKey: "enableDocker",
        enableLabelKey: "settings.host.enable.label",
        enableDescriptionKey: "settings.host.enable.description",
        fields: [
          {
            key: "containerRuntime",
            type: "select",
            labelKey: "settings.host.containerRuntime.label",
            descriptionKey: "settings.host.containerRuntime.description",
            requires: "enableDocker",
            default: "docker",
            options: [
              {
                value: "docker",
                labelKey: "settings.host.containerRuntime.docker",
              },
              {
                value: "podman",
                labelKey: "settings.host.containerRuntime.podman",
              },
            ],
          },
          {
            key: "dockerPath",
            type: "string",
            labelKey: "settings.host.dockerPath.label",
            descriptionKey: "settings.host.dockerPath.description",
            default: "",
            requires: "enableDocker",
          },
          {
            key: "dockerSudo",
            type: "select",
            labelKey: "settings.host.dockerSudo.label",
            descriptionKey: "settings.host.dockerSudo.description",
            requires: "enableDocker",
            default: "none",
            options: [
              {
                value: "none",
                labelKey: "settings.host.dockerSudo.none",
              },
              {
                value: "password",
                labelKey: "settings.host.dockerSudo.password",
              },
              {
                value: "passwordless",
                labelKey: "settings.host.dockerSudo.passwordless",
              },
            ],
          },
          {
            key: "alertProblems",
            type: "boolean",
            labelKey: "settings.host.alertProblems.label",
            descriptionKey: "settings.host.alertProblems.description",
            default: false,
            requires: "enableDocker",
          },
          {
            key: "enableStacks",
            type: "boolean",
            labelKey: "settings.host.enableStacks.label",
            descriptionKey: "settings.host.enableStacks.description",
            default: false,
            requires: "enableDocker",
          },
          {
            key: "stacksRoot",
            type: "string",
            labelKey: "settings.host.stacksRoot.label",
            descriptionKey: "settings.host.stacksRoot.description",
            default: "/opt/stacks",
            requires: "enableStacks",
          },
        ],
      },
      admin: [
        {
          key: "stacksEnabled",
          type: "boolean",
          labelKey: "settings.admin.stacksEnabled.label",
          descriptionKey: "settings.admin.stacksEnabled.description",
          default: false,
        },
      ],
    },
    uiPresets: {
      simple: {
        viewMode: "list",
        containerLayout: "card",
      },
      balanced: {
        viewMode: "list",
        containerLayout: "card",
      },
      advanced: {
        viewMode: "detail",
        containerLayout: "table",
      },
    },
    uses: [
      "homepage.widgets", // plugin-id-ok: widget extension the Homepage plugin reads
      "terminal.resolveTheme",
    ],
    dashboardCards: [
      {
        id: "docker-hosts",
        titleKey: "card.title",
        icon: "Box",
      },
    ],
    operations: {
      actions: [
        {
          id: "docker.list-containers",
          titleKey: "operations.list.title",
          scope: "host",
          risk: "read",
          permission: "use",
          hostAccess: "connect",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
            palette: false,
          },
        },
        {
          id: "docker.summary",
          titleKey: "operations.summary.title",
          scope: "host",
          risk: "read",
          permission: "use",
          hostAccess: "connect",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
            palette: false,
          },
        },
        {
          id: "docker.start-container",
          titleKey: "operations.start.title",
          icon: "Play",
          scope: "resource",
          resource: "docker.container",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
          idempotent: true,
        },
        {
          id: "docker.stop-container",
          titleKey: "operations.stop.title",
          icon: "Square",
          scope: "resource",
          resource: "docker.container",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
          idempotent: true,
        },
        {
          id: "docker.restart-container",
          titleKey: "operations.restart.title",
          icon: "RotateCw",
          scope: "resource",
          resource: "docker.container",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
        },
        {
          id: "docker.pause-container",
          titleKey: "operations.pause.title",
          icon: "Pause",
          scope: "resource",
          resource: "docker.container",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
          idempotent: true,
        },
        {
          id: "docker.unpause-container",
          titleKey: "operations.unpause.title",
          icon: "Play",
          scope: "resource",
          resource: "docker.container",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
          idempotent: true,
        },
        {
          id: "docker.remove-container",
          titleKey: "operations.remove.title",
          icon: "Trash2",
          scope: "resource",
          resource: "docker.container",
          risk: "destructive",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            mcp: false,
            assistant: false,
          },
          inputs: [
            {
              key: "force",
              type: "boolean",
              labelKey: "operations.remove.force",
              default: false,
            },
          ],
        },
        {
          id: "docker.pull-image",
          titleKey: "operations.pullImage.title",
          icon: "Download",
          scope: "host",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
          inputs: [
            {
              key: "image",
              type: "string",
              labelKey: "operations.image.ref",
              required: true,
              pattern: "^[a-zA-Z0-9][a-zA-Z0-9._\\-/:@]*$",
            },
          ],
        },
        {
          id: "docker.remove-image",
          titleKey: "operations.removeImage.title",
          icon: "Trash2",
          scope: "host",
          risk: "destructive",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: false,
            mcp: false,
          },
          inputs: [
            {
              key: "image",
              type: "string",
              labelKey: "operations.image.ref",
              required: true,
              pattern: "^[a-zA-Z0-9][a-zA-Z0-9._\\-/:@]*$",
            },
            {
              key: "force",
              type: "boolean",
              labelKey: "operations.remove.force",
              default: false,
            },
          ],
        },
        {
          id: "docker.prune-images",
          titleKey: "operations.pruneImages.title",
          icon: "Eraser",
          scope: "host",
          risk: "destructive",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: false,
            mcp: false,
          },
          inputs: [
            {
              key: "all",
              type: "boolean",
              labelKey: "operations.pruneImages.all",
              default: false,
            },
          ],
        },
        {
          id: "docker.create-volume",
          titleKey: "operations.createVolume.title",
          icon: "Plus",
          scope: "host",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
          inputs: [
            {
              key: "name",
              type: "string",
              labelKey: "operations.createVolume.name",
              required: true,
              pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$",
            },
          ],
        },
        {
          id: "docker.remove-volume",
          titleKey: "operations.removeVolume.title",
          icon: "Trash2",
          scope: "host",
          risk: "destructive",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: false,
            mcp: false,
          },
          inputs: [
            {
              key: "name",
              type: "string",
              labelKey: "operations.removeVolume.name",
              required: true,
              pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$",
            },
          ],
        },
        {
          id: "docker.prune-volumes",
          titleKey: "operations.pruneVolumes.title",
          icon: "Eraser",
          scope: "host",
          risk: "destructive",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: false,
            mcp: false,
          },
        },
        {
          id: "docker.create-network",
          titleKey: "operations.createNetwork.title",
          icon: "Plus",
          scope: "host",
          risk: "change",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: true,
            mcp: true,
          },
          inputs: [
            {
              key: "name",
              type: "string",
              labelKey: "operations.createNetwork.name",
              required: true,
              pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$",
            },
            {
              key: "driver",
              type: "select",
              labelKey: "operations.createNetwork.driver",
              default: "bridge",
              options: [
                {
                  value: "bridge",
                  labelKey: "operations.createNetwork.drivers.bridge",
                },
                {
                  value: "overlay",
                  labelKey: "operations.createNetwork.drivers.overlay",
                },
                {
                  value: "macvlan",
                  labelKey: "operations.createNetwork.drivers.macvlan",
                },
                {
                  value: "ipvlan",
                  labelKey: "operations.createNetwork.drivers.ipvlan",
                },
              ],
            },
            {
              key: "subnet",
              type: "string",
              labelKey: "operations.createNetwork.subnet",
            },
          ],
        },
        {
          id: "docker.remove-network",
          titleKey: "operations.removeNetwork.title",
          icon: "Trash2",
          scope: "host",
          risk: "destructive",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: false,
            mcp: false,
          },
          inputs: [
            {
              key: "name",
              type: "string",
              labelKey: "operations.removeNetwork.name",
              required: true,
              pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$",
            },
          ],
        },
        {
          id: "docker.prune-networks",
          titleKey: "operations.pruneNetworks.title",
          icon: "Eraser",
          scope: "host",
          risk: "destructive",
          permission: "use",
          hostAccess: "edit",
          dryRun: "describe",
          when: {
            settings: {
              enableDocker: true,
            },
          },
          surfaces: {
            assistant: false,
            mcp: false,
          },
        },
      ],
      resources: [
        {
          id: "docker.container",
          titleKey: "operations.container.title",
          icon: "Box",
          list: "docker.list-containers",
          key: "id",
          name: "name",
          status: "state",
          tab: "docker",
          columns: [
            {
              key: "image",
              titleKey: "operations.container.image",
            },
            {
              key: "status",
              titleKey: "operations.container.status",
              type: "status",
            },
            {
              key: "ports",
              titleKey: "operations.container.ports",
            },
          ],
          filters: ["state"],
        },
      ],
      signals: [
        {
          id: "docker.unhealthy",
          titleKey: "operations.unhealthy.title",
          read: "docker.summary",
          scope: "host",
          kind: "count",
          refreshSec: 60,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
