import type { SharePermissionLevel } from "@/types/ui-types";
export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  status: string;
  state:
    | "created"
    | "running"
    | "paused"
    | "restarting"
    | "removing"
    | "exited"
    | "dead";
  ports: string;
  created: string;
  command?: string;
  labels?: Record<string, string>;
  networks?: string[];
  mounts?: string[];
  /** Termix runs in this container. */
  self?: boolean;
}

export interface DockerStats {
  cpu: string;
  memoryUsed: string;
  memoryLimit: string;
  memoryPercent: string;
  netInput: string;
  netOutput: string;
  blockRead: string;
  blockWrite: string;
  pids?: string;
}

export interface DockerLogOptions {
  tail?: number | "all";
  timestamps?: boolean;
  since?: string;
  until?: string;
  follow?: boolean;
}

export interface DockerValidation {
  available: boolean;
  version?: string;
  runtime?: "docker" | "podman";
  error?: string;
  code?: string;
  features?: DockerFeatures;
}

/** What this runtime can do, so the views hide the rest. */
interface DockerFeatures {
  create: boolean;
  diskUse: boolean;
  buildCache: boolean;
  restartPolicy: boolean;
}

/** A registry login picked or typed for one request. */
export interface LoginChoice {
  credentialId?: number;
  username?: string;
  password?: string;
  remember?: boolean;
  keep?: boolean;
}

export interface SavedLogin {
  registry: string;
  credentialId: number;
}

/** What the views read from a container's inspect output. */
export interface ContainerDetails {
  Id?: string;
  Name?: string;
  Created?: string;
  RestartCount?: number;
  State?: {
    Running?: boolean;
    ExitCode?: number;
    Error?: string;
    StartedAt?: string;
    FinishedAt?: string;
  };
  Config?: {
    Image?: string;
    User?: string;
    WorkingDir?: string;
    Env?: string[] | null;
    Cmd?: string[] | null;
    Entrypoint?: string[] | null;
    Healthcheck?: unknown;
    Labels?: Record<string, string> | null;
  };
  HostConfig?: {
    RestartPolicy?: { Name?: string };
    NetworkMode?: string;
    Memory?: number;
    NanoCpus?: number;
    Privileged?: boolean;
    PortBindings?: Record<
      string,
      { HostIp?: string; HostPort?: string }[] | null
    > | null;
  };
  Mounts?: {
    Type?: string;
    Name?: string;
    Source?: string;
    Destination?: string;
    RW?: boolean;
  }[];
  NetworkSettings?: {
    Networks?: Record<
      string,
      { IPAddress?: string; GlobalIPv6Address?: string } | null
    > | null;
  };
}

/** What the Docker views read from a host. */
export interface DockerHost {
  id: number;
  name?: string;
  ip: string;
  port: number;
  username?: string;
  syncId?: string | null;
  connectionOrigin?: "local" | "remote" | null;
  pluginSettings?: Record<string, Record<string, unknown> | undefined>;
  isShared?: boolean;
  permissionLevel?: SharePermissionLevel;
}

/** The fields toDockerHost reads from a shell or API host. */
export type DockerHostSource = Omit<DockerHost, "id" | "name"> & {
  id: string | number;
  name?: string | null;
};

/** Any host record the shell or an API hands over, as a DockerHost. */
export function toDockerHost(record: DockerHostSource): DockerHost {
  return {
    id: Number(record.id),
    name: record.name ?? undefined,
    ip: record.ip,
    port: record.port,
    username: record.username,
    isShared: record.isShared,
    permissionLevel: record.permissionLevel,
    syncId: record.syncId ?? null,
    connectionOrigin: record.connectionOrigin ?? null,
    pluginSettings: record.pluginSettings,
  };
}

function dockerSettings(
  host: object | null | undefined,
): Record<string, unknown> {
  const all = (host as { pluginSettings?: unknown } | null | undefined)
    ?.pluginSettings as
    Record<string, Record<string, unknown> | undefined> | undefined;
  return all?.docker ?? {};
}

export function dockerEnabled(host: object | null | undefined): boolean {
  return dockerSettings(host).enableDocker === true;
}

export function hostTitle(host: DockerHost): string {
  return host.name || `${host.username ?? ""}@${host.ip}`;
}

/** Whether this host turned stack management on (the admin switch is separate). */
export function stacksEnabledForHost(host: object | null | undefined): boolean {
  return dockerEnabled(host) && dockerSettings(host).enableStacks === true;
}

export type StackState =
  "running" | "partial" | "stopped" | "paused" | "not-deployed";

export interface StackSummary {
  name: string;
  managed: boolean;
  state: StackState;
  running: number;
  total: number;
  composeFile: string | null;
  /** Set for a stack made from a Git repository. */
  git?: { updateAvailable: boolean; checkDue: boolean };
}

export interface StackService {
  service: string;
  name: string;
  id: string;
  image: string;
  state: string;
  status: string;
  health: string;
  ports: string;
}

export interface StackDetailData {
  name: string;
  managed: boolean;
  composeFile: string | null;
  compose: string | null;
  env: string | null;
  declaredServices: string[];
  services: StackService[];
  state: StackState;
  running: number;
  total: number;
  git?: StackGit | null;
  /** Termix runs in this stack. */
  self?: boolean;
}

export interface StackGit {
  url: string;
  branch: string;
  composePath: string;
  credentialId: number | null;
  /** host: git on the host. termix: Termix copies the files over. */
  mode: "host" | "termix";
  commit: string;
  remoteCommit: string | null;
  checkedAt: string | null;
  checkUpdates: boolean;
  updateAvailable: boolean;
}

export interface GitChange {
  status: string;
  path: string;
}

export interface GitPreview {
  head: string;
  target: string;
  commits: { id: string; author: string; date: string; subject: string }[];
  files: GitChange[];
  oldCompose: string;
  newCompose: string;
  localEdits: GitChange[];
}

export interface StackVersionInfo {
  id: number;
  kind: "compose" | "env";
  origin: "create" | "save" | "restore" | "git" | "host";
  savedBy: string | null;
  createdAt: string;
}

export interface StackHistory {
  canEdit: boolean;
  versions: StackVersionInfo[];
}

export interface StackVersion {
  id: number;
  kind: "compose" | "env";
  content: string;
  /** The file on the host now. */
  current: string;
}

export type StackAction =
  | "deploy"
  | "redeploy"
  | "pull"
  | "start"
  | "stop"
  | "restart"
  | "pause"
  | "unpause"
  | "down"
  | "destroy";

type UpdateStatus = "update" | "current" | "unknown" | "pinned";

export interface ImageUpdate {
  status: UpdateStatus;
  reason?: string;
}

export interface DockerImage {
  id: string;
  repository: string;
  tag: string;
  size: string;
  created: string;
  inUse: boolean;
}

export interface DockerVolume {
  name: string;
  driver: string;
  mountpoint: string;
  inUse: boolean;
}

export interface DockerNetwork {
  id: string;
  name: string;
  driver: string;
  builtIn: boolean;
  inUse?: boolean;
}

export type ResourceKind = "image" | "volume" | "network";

export type ResourceAction =
  | "pull-image"
  | "remove-image"
  | "prune-images"
  | "create-volume"
  | "remove-volume"
  | "prune-volumes"
  | "create-network"
  | "remove-network"
  | "prune-networks";

/** The views of an open container. */
export type ContainerPageTab =
  "logs" | "stats" | "console" | "files" | "details";
