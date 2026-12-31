import type { IconComponent } from "./hosts.js";

/** One more field a protocol asks for in Quick Connect, like an SMB share. */
export interface QuickConnectField {
  /** The key in quickConnectLogin.fields; values are always text. */
  key: string;
  labelKey: string;
  hintKey?: string;
  /** A switch stores "true" or "false". */
  kind?: "text" | "password" | "switch" | "select";
  options?: { value: string; labelKey: string }[];
  defaultValue?: string;
  required?: boolean;
  /** Sits under Advanced. */
  advanced?: boolean;
}

export interface QuickConnectOptions {
  showDomain?: boolean;
  /** Core only, not in the SDK yet. */
  fields?: QuickConnectField[];
  /** Core only: another name and hint for the address field. */
  addressLabelKey?: string;
  addressHintKey?: string;
  /** Core only: the protocol has no username, or takes no port. */
  noUsername?: boolean;
  noPort?: boolean;
}

/**
 * A connection protocol next to SSH, shown as a switch in the host editor's
 * General tab and in host filters and Quick Connect. Its switch and port are
 * this plugin's own host settings (declare both in contributes.settings.host).
 */
export interface HostProtocolContribution {
  id: string;
  /** Boolean host setting that turns the protocol on. */
  settingKey: string;
  /** Number host setting holding the port. */
  portKey?: string;
  defaultPort: number;
  titleKey: string;
  descriptionKey?: string;
  /** Added to the host editor's connection origin help while the protocol is on. */
  connectionOriginNoteKey?: string;
  icon: IconComponent;
  order?: number;
  /** Offer it in Quick Connect, optionally with a domain field. */
  quickConnect?: QuickConnectOptions;
}
