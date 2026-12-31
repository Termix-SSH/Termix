/** Host sources, as the server sends them and the Sources screen draws them. */

export type SourcePlacement = "folder" | "group" | "parent";
export type SourceOnGone = "keep" | "tag" | "delete";

/** One field of a source type's own form. */
export interface SourceField {
  key: string;
  /** `host` picks one of the user's hosts. Secrets are never sent back. */
  kind: "text" | "secret" | "textarea" | "select" | "host" | "switch";
  labelKey: string;
  hintKey?: string;
  placeholder?: string;
  required?: boolean;
  advanced?: boolean;
  /**
   * The server the secrets are sent to. A saved secret does not follow it to
   * another one and has to be typed again.
   */
  bindsSecrets?: boolean;
  /** A secret with line breaks, like a key file. */
  multiline?: boolean;
  /** What a select starts on and an empty one means. */
  default?: string;
  options?: Array<{ value: string; labelKey: string }>;
}

export interface SourceTypeInfo {
  id: string;
  nameKey: string;
  fields: SourceField[];
  /** What a new host logs in as when nothing says otherwise. */
  defaultUsername: string;
  /** What a machine sits on, like a node. Without it there is no grouping. */
  parentLabelKey: string | null;
}

/** An i18n key and its values. Never raw output from the other side. */
export interface SourceMessage {
  key: string;
  params?: Record<string, string | number>;
}

export interface HostSourceInfo {
  id: number;
  type: string;
  name: string;
  config: Record<string, unknown>;
  /** Secret fields that have a saved value. */
  savedSecrets: string[];
  authType: string;
  credentialId: number | null;
  username: string;
  folder: string;
  placement: SourcePlacement;
  keepInSync: boolean;
  intervalMinutes: number;
  onGone: SourceOnGone;
  lastSyncAt: string | null;
  lastStatus: "ok" | "error" | null;
  lastError: SourceMessage | null;
  running: boolean;
  /** False while the feature behind the type is turned off. */
  available: boolean;
  hosts: number;
  gone: number;
}

/** A machine in the pick list. */
export interface SourceMachineInfo {
  id: string;
  name: string;
  address: string | null;
  system: "linux" | "windows" | null;
  state: string | null;
  parent: string | null;
  /** The host it already is, or would be linked to. */
  hostId: number | null;
  hostName: string | null;
  /** Already followed by this source, or by another one. */
  /** Left unpicked until the user picks it. */
  optional: boolean;
  status: "new" | "linked" | "elsewhere" | "skipped";
}

export interface SourceListing {
  /** The folder new hosts go in when none is set. */
  folder: string;
  machines: SourceMachineInfo[];
}

export interface HostSourceLink {
  sourceId: number;
  name: string;
  type: string;
  gone: boolean;
}
