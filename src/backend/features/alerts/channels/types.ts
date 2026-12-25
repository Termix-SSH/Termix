import type { PluginFetch } from "../../../plugins/sdk/backend.js";
import type {
  AlertLink,
  ChannelType,
  Severity,
} from "../../../../types/alerts/types.js";
import type { VapidKeys } from "../web-push.js";

export interface OutgoingAlert {
  /** The inbox item, so a tap on a phone can open it. */
  itemId?: number;
  title: string;
  body: string;
  severity: Severity;
  /** The trouble is over. */
  resolved?: boolean;
  category: string;
  source: string;
  link?: AlertLink | null;
  context?: Record<string, unknown> | null;
}

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
}

export interface SendMail {
  (
    smtp: SmtpSettings,
    message: {
      to: string[];
      subject: string;
      text: string;
    },
  ): Promise<void>;
}

interface WebPushSender {
  keys: () => Promise<VapidKeys>;
  /** Posts bytes to a push service, behind the outbound guard. */
  post: (
    url: string,
    init: { headers: Record<string, string>; body: Buffer },
  ) => Promise<Response>;
}

export interface SenderDeps {
  fetch: PluginFetch;
  webPush?: WebPushSender;
  /** Hosts the admin lets channels reach on a private network. */
  privateAllowlist: () => Promise<string[]>;
  smtp: () => Promise<SmtpSettings | null>;
  sendMail: SendMail;
}

export type ChannelConfig = Record<string, unknown>;

/** Posts to an address the user typed and throws when the answer is not ok. */
export type Post = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<void>;

/** Everything about one place alerts can go. */
export interface Channel {
  /** Config fields that hold a secret. They never go back to the browser. */
  secrets: readonly string[];
  /** What is wrong with a config, or null when it can be saved. */
  check(config: ChannelConfig): string | null;
  /** Throws when the alert did not get there. */
  send(
    config: ChannelConfig,
    alert: OutgoingAlert,
    tools: { post: Post; deps: SenderDeps },
  ): Promise<void>;
}

export type ChannelList = Record<ChannelType, Channel>;
