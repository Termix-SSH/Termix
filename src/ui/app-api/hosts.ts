import type { ComponentType } from "react";
import type { HostSshOptions } from "../../types/ssh-options.js";

export type Disposer = () => void;

/** A Lucide icon or anything with the same props. */
export type IconComponent = ComponentType<{
  className?: string;
  size?: number | string;
  strokeWidth?: number | string;
}>;

/**
 * A host as the shell hands it to a plugin. Every field is listed here and
 * core builds the record field by field, so a plugin cannot come to depend on
 * a core column that is not part of this contract. A plugin's own host
 * settings are in `pluginSettings[<plugin id>]`.
 */
export interface PluginHostRecord {
  id: string;
  name: string;
  ip: string;
  port: number;
  username?: string;
  folder?: string;
  tags?: string[];
  pin?: boolean;
  notes?: string;
  /** The user's own name and value pairs (rack, owner, ticket link). */
  customFields?: { name: string; value: string }[];
  /** Stable across a desktop and the server it syncs with. */
  syncId?: string | null;
  /** Sub-host nesting: the host this one is organized under. */
  parentHostId?: string | null;
  authType?: string;
  credentialId?: string | number | null;
  overrideCredentialUsername?: boolean;
  /** Whether the host has a saved SSH password. The value never reaches plugins. */
  hasPassword?: boolean;
  /** Whether the host has a saved sudo password. The value never reaches plugins. */
  hasSudoPassword?: boolean;
  /** "ssh", or the id of the plugin protocol a host without SSH uses. */
  connectionType?: string;
  /** Desktop app: where connections to this host start from. */
  connectionOrigin?: "local" | "remote" | null;
  enableSsh?: boolean;
  sshPort?: number;
  jumpHosts?: { hostId: string | number }[];
  statusCheckEnabled?: boolean;
  /** Seconds between status checks; null follows the global setting. */
  statusCheckInterval?: number | null;
  /** Keepalive, legacy algorithms, agent and environment options. */
  sshOptions?: HostSshOptions | null;
  /**
   * This plugin's own host settings, under its id, secrets redacted. Another
   * plugin's settings never appear here; ask that plugin through an action.
   */
  pluginSettings?: Record<string, Record<string, unknown>>;
  /** Each declared protocol's login, secrets left out. */
  protocolAuth?: Record<string, HostProtocolAuthSummary>;
  /** Set on a Quick Connect host, which is never saved. */
  quickConnectLogin?: QuickConnectLogin;
  /** Quick Connect only: core can save this host as it is. */
  quickConnectSavable?: boolean;
  /** Assigned when a host is opened in a tab; tells duplicate tabs apart. */
  instanceId?: string;
  /** Core's status: "online" when the host answers. */
  status?: "online" | "reachable" | "offline" | "unknown";
  online?: boolean;
  /** Someone else owns this host and shared it with the user. */
  isShared?: boolean;
  permissionLevel?: "connect" | "view" | "edit" | "manage";
  sharedExpiresAt?: string;
  ownerUsername?: string;
  /**
   * A shared host's login per protocol ("ssh" or a plugin protocol): whether
   * the owner shared theirs, and the recipient's own credential if they had
   * to pick one.
   */
  authOverrides?: Partial<Record<string, HostAuthOverrideSummary>>;
  /** A read-only copy of a host shared with the linked account. */
  sharedCopy?: boolean;
  /** Desktop only: kept on this device, never synced to the server. */
  localOnly?: boolean;
}

export interface HostAuthOverrideSummary {
  credentialId?: number | string;
  required: boolean;
  ownerAuthShared: boolean;
}

/** The protocol login a Quick Connect host carries, in plain text. */
export interface QuickConnectLogin {
  protocol: string;
  username?: string;
  password?: string;
  /** "domain" when the protocol's Quick Connect entry shows that field. */
  fields?: Record<string, string>;
  /**
   * A saved credential the protocol plugin resolves on the server with
   * ctx.credentials.resolveLogin, instead of username and password. Its
   * secret never reaches the browser. Termix 26.11.3.
   */
  credentialId?: number;
  /**
   * Start the session without the user's input, for a protocol plugin that
   * supports it (Remote Desktop 1.4.3). Only ever turns input off.
   */
  viewOnly?: boolean;
}

/** "direct" (a username and password), "credential" (a saved one) or "none". */
export type HostProtocolAuthType = "direct" | "credential" | "none";

/** A host's login for a protocol a plugin declares, as the host API returns it. */
export interface HostProtocolAuthSummary {
  authType: HostProtocolAuthType;
  /** Left out for a shared recipient at connect level. */
  credentialId?: number | null;
  username?: string | null;
  /** The declared non-secret credential fields. */
  fields?: Record<string, string>;
  /** Owner only. */
  hasPassword?: boolean;
  /** Owner only: the secret credential fields that hold a value. */
  secretFieldKeys?: string[];
}

/**
 * One protocol's login in the host editor form (`form.protocolAuth[id]`).
 * Core sends it with the host; `password` and secret fields hold
 * HOST_PROTOCOL_SECRET_KEPT while the saved value is left alone.
 */
export interface HostProtocolAuthForm {
  authType: HostProtocolAuthType;
  credentialId: string;
  username: string;
  password: string;
  fields: Record<string, string>;
}

/** Stands in for a saved protocol secret the editor has not changed. */
export const HOST_PROTOCOL_SECRET_KEPT = "existing_protocol_secret";
