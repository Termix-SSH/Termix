/**
 * What a feature gives to be a host source: its form fields and a way to list
 * machines. Picking, matching, syncing and showing them is the shared
 * engine's work, see reconcile.ts. Internal to core, not in the plugin SDK.
 */

import type {
  PluginHostCreateInput,
  PluginHostRecord,
  PluginHosts,
} from "../../plugins/sdk/backend.js";
import type {
  SourceField,
  SourceMessage,
} from "../../../types/host-sources.js";

export interface SourceMachine {
  /** Never changes for the same machine, also after a rename or a move. */
  id: string;
  /** Empty while the source does not know it. A host then keeps its name. */
  name: string;
  /** Best one first. Empty when it is off or not known yet. */
  addresses: string[];
  /** A Windows machine becomes a remote desktop host. */
  system?: "linux" | "windows" | null;
  state?: string | null;
  /** Tags this source keeps up to date on the host. */
  tags: string[];
  /** What it runs on. `hostId` when that is one of the user's hosts. */
  parent?: { name: string; hostId?: number | null };
  /** A login name the machine itself asks for. */
  username?: string | null;
  /** A login type without a secret this machine offers, used for a new host. */
  login?: string;
  /** Only added when the user picks it, like a phone. */
  optional?: boolean;
  /** More fields for a new host. An existing host never gets them. */
  create?: Partial<PluginHostCreateInput>;
}

export interface SourceMachines {
  machines: SourceMachine[];
  /**
   * Two sources with the same scope list the same machines, like two nodes
   * of one cluster, so a machine gets one host between them.
   */
  scope?: string | null;
  /** The folder for new hosts when the source has none set. */
  label?: string | null;
}

export interface ListInput {
  userId: string;
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  /**
   * Only what one cheap call gives. Used to test the source and to pick from,
   * so addresses may be left out.
   */
  quick: boolean;
  /** Machines that have a host already, so what only a new host needs can be skipped. */
  known: ReadonlySet<string>;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** What an older release left on a host about the machine it stands for. */
export interface SourceClaim {
  machineId: string;
  /** Tags the old sync put on it. */
  tags: string[];
  /** The parent host the old sync put it under. */
  parentHostId?: number | null;
  /** The user made this host, so only its address follows. */
  linked?: boolean;
}

export const DEFAULT_USERNAME = "root";

export interface SourceType {
  id: string;
  /** The feature it comes from, whose host settings it keeps. */
  featureId: string;
  nameKey: string;
  fields: SourceField[];
  parentLabelKey?: string;
  /** The login name new hosts get without another one. Else it is root. */
  defaultUsername?: string;
  /** The tag for a host whose machine is gone. */
  goneTag: string;
  /** The feature's ctx.hosts. Its records carry the feature's settings. */
  hosts: Pick<PluginHosts, "listOwned" | "create" | "update" | "delete">;
  /** A feature permission needed to use it, as `<feature>.<name>`. */
  permission?: string;
  /** Called once when the user adds a source of this type. */
  added?(config: Record<string, unknown>): Promise<void>;
  /** Throws a SourceError when the list is not complete. */
  list(input: ListInput): Promise<SourceMachines>;
  claim?(
    host: PluginHostRecord,
    source: {
      config: Record<string, unknown>;
      scope: string | null;
      machines: SourceMachine[];
    },
  ): SourceClaim | null;
  /**
   * The feature's own settings to keep on the host. Nothing that changes on
   * every sync, or each one rewrites every host.
   */
  hostSettings?(
    machine: SourceMachine,
    input: {
      current: Record<string, unknown>;
      config: Record<string, unknown>;
      scope: string | null;
      linked: boolean;
    },
  ): Promise<Record<string, unknown>> | Record<string, unknown>;
}

/** A failure the user can be told about, as an i18n key. */
export class SourceError extends Error {
  constructor(
    readonly key: string,
    readonly params?: SourceMessage["params"],
  ) {
    super(key);
    this.name = "SourceError";
  }

  toMessage(): SourceMessage {
    return this.params
      ? { key: this.key, params: this.params }
      : { key: this.key };
  }
}
