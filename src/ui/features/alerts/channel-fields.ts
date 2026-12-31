import type { ChannelType } from "../../../types/alerts/types.js";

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

type TextKey = Exclude<
  keyof Draft,
  "type" | "method" | "allowPrivateNetwork" | "mobile" | "name"
>;

interface FieldSpec {
  key: TextKey;
  label: string;
  hint?: string;
  placeholder: string;
  /** A saved value is never sent back; empty keeps it. */
  keep?: boolean;
  secret?: boolean;
  /** Plain font, for names and addresses people type. */
  plain?: boolean;
  rows?: number;
  /** The name in the saved config, when it is not the key. */
  configKey?: string;
}

export interface ChannelForm {
  /** The fields to ask for, in order. */
  fields: FieldSpec[];
  /** May send to an address on a private network. */
  privateNetwork?: boolean;
}

/** What the form shows for each channel type. */
export const CHANNEL_FORMS: Record<ChannelType, ChannelForm> = {
  webhook: {
    privateNetwork: true,
    fields: [
      {
        key: "url",
        label: "channels.webhookUrl",
        hint: "channels.webhookHint",
        placeholder: "https://example.com/webhook",
        keep: true,
      },
      {
        key: "headers",
        label: "channels.headers",
        hint: "channels.headersHint",
        placeholder: "Authorization: Bearer ...",
        rows: 3,
      },
      {
        key: "bodyTemplate",
        label: "channels.bodyTemplate",
        hint: "channels.bodyTemplateHint",
        placeholder: '{"text": "{{title}}: {{message}}"}',
        rows: 5,
      },
    ],
  },
  telegram: {
    fields: [
      {
        key: "token",
        label: "channels.telegramToken",
        hint: "channels.telegramTokenHint",
        placeholder: "123456:ABC...",
        keep: true,
        secret: true,
      },
      {
        key: "chatId",
        label: "channels.telegramChat",
        hint: "channels.telegramChatHint",
        placeholder: "-1001234567890",
      },
    ],
  },
  ntfy: {
    privateNetwork: true,
    fields: [
      {
        key: "url",
        label: "channels.ntfyServer",
        placeholder: "https://ntfy.sh",
      },
      {
        key: "topic",
        label: "channels.ntfyTopic",
        placeholder: "termix-alerts",
      },
      {
        key: "token",
        label: "channels.ntfyToken",
        placeholder: "tk_...",
        keep: true,
        secret: true,
      },
    ],
  },
  discord: {
    fields: [
      {
        key: "url",
        label: "channels.discordUrl",
        hint: "channels.discordHint",
        placeholder: "https://discord.com/api/webhooks/...",
        keep: true,
      },
      {
        key: "username",
        label: "channels.discordUsername",
        placeholder: "Termix",
        plain: true,
      },
      {
        key: "avatarUrl",
        label: "channels.discordAvatar",
        placeholder: "https://example.com/avatar.png",
        configKey: "avatar_url",
      },
    ],
  },
  slack: {
    fields: [
      {
        key: "url",
        label: "channels.slackUrl",
        hint: "channels.slackHint",
        placeholder: "https://hooks.slack.com/services/...",
        keep: true,
      },
    ],
  },
  teams: {
    fields: [
      {
        key: "url",
        label: "channels.teamsUrl",
        hint: "channels.teamsHint",
        placeholder: "https://...logic.azure.com/workflows/...",
        keep: true,
      },
    ],
  },
  gotify: {
    privateNetwork: true,
    fields: [
      {
        key: "url",
        label: "channels.gotifyServer",
        placeholder: "https://gotify.example.com",
      },
      {
        key: "token",
        label: "channels.gotifyToken",
        hint: "channels.gotifyTokenHint",
        placeholder: "A...",
        keep: true,
        secret: true,
      },
    ],
  },
  pushover: {
    fields: [
      {
        key: "token",
        label: "channels.pushoverToken",
        hint: "channels.pushoverTokenHint",
        placeholder: "azGDORePK8gMaC0QOYAMyEEuzJnyUi",
        keep: true,
        secret: true,
      },
      {
        key: "userKey",
        label: "channels.pushoverUser",
        hint: "channels.pushoverUserHint",
        placeholder: "uQiRzpo4DXghDmr9QzzfQu27cmVRsG",
        keep: true,
        secret: true,
      },
    ],
  },
  matrix: {
    privateNetwork: true,
    fields: [
      {
        key: "url",
        label: "channels.matrixServer",
        placeholder: "https://matrix.org",
      },
      {
        key: "roomId",
        label: "channels.matrixRoom",
        hint: "channels.matrixRoomHint",
        placeholder: "!abcdef:matrix.org",
      },
      {
        key: "token",
        label: "channels.matrixToken",
        hint: "channels.matrixTokenHint",
        placeholder: "syt_...",
        keep: true,
        secret: true,
      },
    ],
  },
  email: {
    fields: [
      {
        key: "to",
        label: "channels.emailTo",
        hint: "channels.emailHint",
        placeholder: "ops@example.com",
        plain: true,
      },
    ],
  },
  mobile: { fields: [] },
  webpush: { fields: [] },
};
