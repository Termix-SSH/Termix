/**
 * What each share level may do on a host. tests/share-levels.api.ts calls every
 * action as each level against a real server, and the UI test
 * hosts/editor/share-levels.test.ts checks that the screens offer the same.
 */
export const SHARE_LEVELS = ["connect", "view", "edit", "manage"] as const;

export type ShareLevel = (typeof SHARE_LEVELS)[number];

export interface HostAction {
  does: string;
  /** The lowest share level that may do it. */
  from: ShareLevel | "owner";
  call: string;
  body?: Record<string, unknown>;
  query?: Record<string, string>;
  /** Good answers besides 200. */
  answers?: number[];
  /** Its line in authz.json, when that names a level of its own. */
  authz?: string;
  /** The UI check that shows or hides it. */
  shown?:
    | "shareAllows"
    | "canEditHost"
    | "canShareHost"
    | "canDeleteHost"
    | "canMoveHost"
    | "canMaintain"
    | "canMute";
}

const FILES = "/plugin-api/file-manager";
const DOCKER = "/plugin-api/docker";
const STATS = "/plugin-api/host-metrics";
const TUNNELS = "/plugin-api/tunnels";

/** {host}, {files}, {docker} and the rest are filled in by the test. */
export const HOST_ACTIONS: HostAction[] = [
  {
    does: "open the host",
    from: "connect",
    call: "GET /host/db/host/{host}",
    authz: "GET /host/db/host/:id",
  },
  {
    does: "check the connection",
    from: "connect",
    call: "POST /host/db/host/{host}/check",
    answers: [202],
    authz: "POST /host/db/host/:id/check",
  },
  {
    does: "see if it is online",
    from: "connect",
    call: "GET /host/status/{host}",
    authz: "GET /host/status/:id",
  },
  {
    does: "read its files",
    from: "connect",
    call: `GET ${FILES}/listFiles`,
    query: { sessionId: "{files}", path: "{dir}" },
  },
  {
    does: "write a file",
    from: "connect",
    call: `POST ${FILES}/writeFile`,
    body: { sessionId: "{files}", path: "{dir}/{level}.txt", content: "hi" },
  },
  {
    does: "list containers",
    from: "connect",
    call: `GET ${DOCKER}/containers/{docker}`,
  },
  {
    does: "read container logs",
    from: "connect",
    call: `GET ${DOCKER}/containers/{docker}/{container}/logs`,
  },
  {
    does: "read the stats history",
    from: "connect",
    call: `GET ${STATS}/metrics/history/{host}`,
    query: { range: "1h" },
    authz: `GET ${STATS}/metrics/history/:id`,
  },
  {
    does: "wake the host",
    from: "connect",
    call: "POST /plugin-api/wake-on-lan/host/{host}/wake",
    answers: [202],
    authz: "POST /plugin-api/wake-on-lan/host/:hostId/wake",
  },
  {
    does: "search files",
    from: "view",
    call: `POST ${FILES}/search`,
    body: {
      sessionId: "{files}",
      path: "{dir}",
      query: "hi",
      mode: "names",
    },
    shown: "shareAllows",
  },
  {
    does: "count a folder",
    from: "view",
    call: `POST ${FILES}/treeCount`,
    body: { sessionId: "{files}", path: "{dir}" },
    shown: "shareAllows",
  },
  {
    does: "make a link to a file",
    from: "edit",
    call: `POST ${FILES}/createLink`,
    body: {
      sessionId: "{files}",
      folder: "{dir}",
      name: "link-{level}",
      target: "{dir}",
    },
    shown: "shareAllows",
  },
  {
    does: "change permissions",
    from: "edit",
    call: `POST ${FILES}/changeTree`,
    body: { sessionId: "{files}", path: "{dir}", mode: "755" },
    shown: "shareAllows",
  },
  {
    does: "start a container",
    from: "edit",
    call: `POST ${DOCKER}/containers/{docker}/{container}/start`,
    shown: "shareAllows",
  },
  {
    does: "read the edit form",
    from: "edit",
    call: "GET /plugins/ssh-terminal/settings/host/{host}",
    authz: "GET /plugins/:id/settings/host/:hostId",
    shown: "canEditHost",
  },
  {
    does: "change the notes",
    from: "edit",
    call: "PATCH /host/db/host/{host}/notes",
    body: { notes: "by {level}" },
    answers: [204],
    authz: "PATCH /host/db/host/:id/notes",
    shown: "canEditHost",
  },
  {
    does: "keep tmux on",
    from: "edit",
    call: "PUT /plugin-api/ssh-terminal/hosts/{host}/auto-tmux",
    body: { enabled: false },
    authz: "PUT /plugin-api/ssh-terminal/hosts/:hostId/auto-tmux",
    shown: "canEditHost",
  },
  {
    does: "save its tunnels",
    from: "edit",
    call: `PUT ${TUNNELS}/saved/{host}`,
    body: { connections: [] },
    authz: `PUT ${TUNNELS}/saved/:hostId`,
    shown: "canEditHost",
  },
  {
    does: "stop its tunnels",
    from: "edit",
    call: `POST ${TUNNELS}/disconnect`,
    body: { tunnelName: "web:{host}:none" },
    authz: `POST ${TUNNELS}/disconnect`,
    shown: "shareAllows",
  },
  {
    does: "run a snippet on it",
    from: "edit",
    call: "POST /plugin-api/snippets/execute",
    body: { snippetId: "{snippet}", hostId: "{host}" },
    shown: "shareAllows",
  },
  {
    does: "look for updates",
    from: "edit",
    call: `POST ${STATS}/upkeep/check/{host}`,
    body: { updates: false },
    authz: `POST ${STATS}/upkeep/check/:id`,
    shown: "canMaintain",
  },
  {
    does: "mute its alerts",
    from: "edit",
    call: "POST /plugin-api/alerts/maintenance",
    body: { hostId: "{host}", minutes: 5 },
    answers: [201],
    authz: "POST /plugin-api/alerts/maintenance",
    shown: "canMute",
  },
  {
    does: "see who it is shared with",
    from: "manage",
    call: "GET /rbac/host/{host}/access",
    authz: "GET /rbac/host/:id/access",
    shown: "canShareHost",
  },
  {
    does: "share it on",
    from: "manage",
    call: "POST /rbac/host/{host}/share",
    body: {
      targets: [{ type: "user", id: "{friend}" }],
      permissionLevel: "connect",
    },
    authz: "POST /rbac/host/:id/share",
    shown: "canShareHost",
  },
  {
    does: "change a share",
    from: "manage",
    call: "PATCH /rbac/host/{host}/access/{access}",
    body: { permissionLevel: "connect" },
    authz: "PATCH /rbac/host/:id/access/:accessId",
    shown: "canShareHost",
  },
  {
    does: "read its password",
    from: "owner",
    call: "GET /host/db/host/{host}/password",
    query: { field: "password" },
  },
  {
    does: "move it to a folder",
    from: "owner",
    call: "PATCH /host/bulk-update",
    body: { hostIds: ["{host}"], updates: { folder: "" } },
    shown: "canMoveHost",
  },
  {
    does: "delete it",
    from: "owner",
    call: "DELETE /host/db/host/{host}",
    authz: "DELETE /host/db/host/:id",
    shown: "canDeleteHost",
  },
];
