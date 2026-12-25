import type {
  ChannelDetail,
  ChannelType,
} from "../../../types/alerts/types.js";
import { CHANNEL_FORMS } from "./channel-fields";

export interface Draft {
  name: string;
  type: ChannelType;
  url: string;
  method: "POST" | "PUT";
  headers: string;
  bodyTemplate: string;
  topic: string;
  token: string;
  chatId: string;
  userKey: string;
  roomId: string;
  username: string;
  avatarUrl: string;
  to: string;
  allowPrivateNetwork: boolean;
  /** A mobile channel's config as saved, sent back unchanged. */
  mobile: Record<string, unknown>;
}

export const EMPTY: Draft = {
  name: "",
  type: "webhook",
  url: "",
  method: "POST",
  headers: "",
  bodyTemplate: "",
  topic: "",
  token: "",
  chatId: "",
  userKey: "",
  roomId: "",
  username: "",
  avatarUrl: "",
  to: "",
  allowPrivateNetwork: false,
  mobile: {},
};

const str = (value: unknown) => (typeof value === "string" ? value : "");

export function draftFrom(channel: ChannelDetail): Draft {
  const config = channel.config;
  const headers =
    config.headers && typeof config.headers === "object"
      ? Object.entries(config.headers as Record<string, unknown>)
          .map(([key, value]) => `${key}: ${String(value)}`)
          .join("\n")
      : "";
  return {
    ...EMPTY,
    name: channel.name,
    type: channel.type,
    url: str(config.url) || (channel.type === "ntfy" ? "https://ntfy.sh" : ""),
    method: config.method === "PUT" ? "PUT" : "POST",
    headers,
    bodyTemplate: str(config.bodyTemplate),
    topic: str(config.topic),
    token: str(config.token),
    chatId: str(config.chatId),
    userKey: str(config.userKey),
    roomId: str(config.roomId),
    username: str(config.username),
    avatarUrl: str(config.avatar_url),
    to: str(config.to),
    allowPrivateNetwork: config.allowPrivateNetwork === true,
    mobile: channel.type === "mobile" ? { ...config } : {},
  };
}

export function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at <= 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    if (key) headers[key] = value;
  }
  return headers;
}

/** The config to save. Empty fields are left out, which keeps a saved secret. */
export function configFrom(draft: Draft): Record<string, unknown> {
  if (draft.type === "mobile") return { ...draft.mobile };
  const { fields, privateNetwork } = CHANNEL_FORMS[draft.type];
  const config: Record<string, unknown> = {};
  for (const { key, configKey } of fields) {
    const text = draft[key].trim();
    if (text) config[configKey ?? key] = text;
  }
  if (draft.type === "webhook") {
    const headers = parseHeaders(draft.headers);
    if (Object.keys(headers).length > 0) config.headers = headers;
    else delete config.headers;
    config.method = draft.method;
  }
  if (privateNetwork && draft.allowPrivateNetwork) {
    config.allowPrivateNetwork = true;
  }
  return config;
}
