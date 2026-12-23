import type { ListInput } from "../../../hosts/sources/types.js";
import type { SourceField } from "../../../../types/host-sources.js";
import type { Call } from "./http.js";

export type InstanceState = "running" | "stopped" | "other";

export interface CloudInstance {
  /** Unique at this provider, and never changes for the same machine. */
  id: string;
  name: string;
  publicIp: string | null;
  privateIp: string | null;
  region: string;
  state: InstanceState;
  /** Plain labels or "key:value" pairs from the cloud. */
  tags?: string[];
  /** The login name the cloud knows about, when it does. */
  user?: string;
  windows?: boolean;
}

export interface CloudListing {
  instances: CloudInstance[];
  /** The account, for a provider whose ids repeat between accounts. */
  account?: string | null;
}

export interface ProviderInput extends Pick<
  ListInput,
  "quick" | "signal" | "onProgress"
> {
  /** The form's fields, with the keys. */
  values: Record<string, string>;
  call: Call;
}

export interface Provider {
  id: string;
  /** What its images log in as. */
  defaultUser: string;
  fields: SourceField[];
  /** Throws when any part of the list could not be read. */
  list(input: ProviderInput): Promise<CloudListing>;
}
