import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { cn } from "@/lib/utils";
import { InlineView } from "@/components/surface/surface-scope";
import { FormFooter } from "@/components/list-kit";
import {
  CREATABLE_CHANNEL_TYPES,
  type ChannelType,
} from "../../../types/alerts/types.js";
import { EMPTY, configFrom, draftFrom, type Draft } from "./channel-config";
import type { AlertsApi } from "./api";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
        {label}
      </label>
      {children}
      {hint && (
        <span className="text-[10px] text-muted-foreground">{hint}</span>
      )}
    </div>
  );
}

export function ChannelDialog({
  api,
  open,
  channelId,
  emailAvailable,
  onOpenChange,
  onSaved,
}: {
  api: AlertsApi;
  open: boolean;
  /** Null to create a new channel. */
  channelId: number | null;
  emailAvailable: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saved, setSaved] = useState<{ fields: string[]; urlHint: string }>({
    fields: [],
    urlHint: "",
  });
  const [savedType, setSavedType] = useState<ChannelType | null>(null);
  const [saving, setSaving] = useState(false);
  // Saved secrets never come back from the server; empty keeps them.
  const keep = (field: string, fallback: string) =>
    saved.fields.includes(field) && draft.type === savedType
      ? field === "url" && saved.urlHint
        ? t("channels.savedUrl", { origin: saved.urlHint })
        : t("channels.savedKeep")
      : fallback;

  useEffect(() => {
    if (!open) return;
    if (channelId === null) {
      setDraft(EMPTY);
      setSaved({ fields: [], urlHint: "" });
      setSavedType(null);
      return;
    }
    api
      .channel(channelId)
      .then((channel) => {
        setDraft(draftFrom(channel));
        setSaved({
          fields: channel.saved ?? [],
          urlHint: channel.hints?.url ?? "",
        });
        setSavedType(channel.type);
      })
      .catch((error) =>
        toast.error(error instanceof Error ? error.message : String(error)),
      );
  }, [api, channelId, open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const pickType = (type: ChannelType) =>
    setDraft((current) => ({
      ...current,
      type,
      url:
        type === "ntfy" && !current.url
          ? "https://ntfy.sh"
          : type !== "ntfy" && current.url === "https://ntfy.sh"
            ? ""
            : current.url,
    }));

  const save = async () => {
    if (!draft.name.trim()) {
      toast.error(t("channels.nameRequired"));
      return;
    }
    setSaving(true);
    try {
      const input = {
        name: draft.name.trim(),
        type: draft.type,
        config: configFrom(draft),
      };
      if (channelId === null) await api.createChannel(input);
      else await api.updateChannel(channelId, input);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const canReachPrivate =
    draft.type === "webhook" ||
    draft.type === "ntfy" ||
    draft.type === "gotify" ||
    draft.type === "matrix";

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={channelId === null ? t("channels.add") : t("channels.edit")}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          cancelLabel={t("actions.cancel")}
          onSave={() => void save()}
          saveLabel={t("actions.save")}
          saving={saving}
        />
      }
    >
      <div className="flex flex-col gap-3 py-2">
        <Field label={t("channels.name")}>
          <Input
            value={draft.name}
            onChange={(event) => set("name", event.target.value)}
            className="text-sm"
          />
        </Field>

        {draft.type === "mobile" ? (
          <Field label={t("channels.type")}>
            <span className="text-sm">{t("settings.group.mobile")}</span>
            <span className="text-[10px] text-muted-foreground">
              {t("settings.mobileHint")}
            </span>
          </Field>
        ) : (
          <Field label={t("channels.type")}>
            <div className="flex flex-wrap gap-2">
              {CREATABLE_CHANNEL_TYPES.map((type) => {
                const disabled = type === "email" && !emailAvailable;
                return (
                  <button
                    key={type}
                    type="button"
                    disabled={disabled}
                    title={
                      disabled ? t("channels.emailUnavailable") : undefined
                    }
                    onClick={() => pickType(type)}
                    className={cn(
                      "px-3 py-1 text-xs font-semibold border transition-colors disabled:opacity-40 disabled:cursor-not-allowed",
                      draft.type === type
                        ? "border-accent-brand/40 bg-accent-brand/10 text-accent-brand"
                        : "border-border text-muted-foreground hover:border-accent-brand/30",
                    )}
                  >
                    {t(`channels.types.${type}`)}
                  </button>
                );
              })}
            </div>
            {draft.type === "email" && !emailAvailable && (
              <span className="text-[10px] text-destructive">
                {t("channels.emailUnavailable")}
              </span>
            )}
          </Field>
        )}

        {draft.type === "webhook" && (
          <>
            <Field
              label={t("channels.webhookUrl")}
              hint={t("channels.webhookHint")}
            >
              <Input
                value={draft.url}
                onChange={(event) => set("url", event.target.value)}
                placeholder={keep("url", "https://example.com/webhook")}
                className="text-sm font-mono"
              />
            </Field>
            <Field label={t("channels.method")}>
              <div className="flex gap-2">
                {(["POST", "PUT"] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => set("method", method)}
                    className={cn(
                      "px-3 py-1 text-xs font-mono border transition-colors",
                      draft.method === method
                        ? "border-accent-brand/40 bg-accent-brand/10 text-accent-brand"
                        : "border-border text-muted-foreground",
                    )}
                  >
                    {method}
                  </button>
                ))}
              </div>
            </Field>
            <Field
              label={t("channels.headers")}
              hint={t("channels.headersHint")}
            >
              <Textarea
                value={draft.headers}
                onChange={(event) => set("headers", event.target.value)}
                placeholder="Authorization: Bearer ..."
                rows={3}
                className="text-xs font-mono"
              />
            </Field>
            <Field
              label={t("channels.bodyTemplate")}
              hint={t("channels.bodyTemplateHint")}
            >
              <Textarea
                value={draft.bodyTemplate}
                onChange={(event) => set("bodyTemplate", event.target.value)}
                placeholder={'{"text": "{{title}}: {{message}}"}'}
                rows={5}
                className="text-xs font-mono"
              />
            </Field>
          </>
        )}

        {draft.type === "telegram" && (
          <>
            <Field
              label={t("channels.telegramToken")}
              hint={t("channels.telegramTokenHint")}
            >
              <PasswordInput
                value={draft.token}
                onChange={(event) => set("token", event.target.value)}
                placeholder={keep("token", "123456:ABC...")}
                className="h-8 pr-8 text-sm font-mono"
              />
            </Field>
            <Field
              label={t("channels.telegramChat")}
              hint={t("channels.telegramChatHint")}
            >
              <Input
                value={draft.chatId}
                onChange={(event) => set("chatId", event.target.value)}
                placeholder="-1001234567890"
                className="text-sm font-mono"
              />
            </Field>
          </>
        )}

        {draft.type === "ntfy" && (
          <>
            <Field label={t("channels.ntfyServer")}>
              <Input
                value={draft.url}
                onChange={(event) => set("url", event.target.value)}
                placeholder="https://ntfy.sh"
                className="text-sm font-mono"
              />
            </Field>
            <Field label={t("channels.ntfyTopic")}>
              <Input
                value={draft.topic}
                onChange={(event) => set("topic", event.target.value)}
                placeholder="my-alerts"
                className="text-sm font-mono"
              />
            </Field>
            <Field label={t("channels.ntfyToken")}>
              <PasswordInput
                value={draft.token}
                onChange={(event) => set("token", event.target.value)}
                placeholder={keep("token", "tk_...")}
                className="h-8 pr-8 text-sm font-mono"
              />
            </Field>
          </>
        )}

        {draft.type === "discord" && (
          <>
            <Field
              label={t("channels.discordUrl")}
              hint={t("channels.discordHint")}
            >
              <Input
                value={draft.url}
                onChange={(event) => set("url", event.target.value)}
                placeholder={keep(
                  "url",
                  "https://discord.com/api/webhooks/...",
                )}
                className="text-sm font-mono"
              />
            </Field>
            <Field label={t("channels.discordUsername")}>
              <Input
                value={draft.username}
                onChange={(event) => set("username", event.target.value)}
                placeholder="Termix"
                className="text-sm"
              />
            </Field>
            <Field label={t("channels.discordAvatar")}>
              <Input
                value={draft.avatarUrl}
                onChange={(event) => set("avatarUrl", event.target.value)}
                placeholder="https://example.com/avatar.png"
                className="text-sm font-mono"
              />
            </Field>
          </>
        )}

        {(draft.type === "slack" || draft.type === "teams") && (
          <Field
            label={t(`channels.${draft.type}Url`)}
            hint={t(`channels.${draft.type}Hint`)}
          >
            <Input
              value={draft.url}
              onChange={(event) => set("url", event.target.value)}
              placeholder={keep(
                "url",
                draft.type === "slack"
                  ? "https://hooks.slack.com/services/..."
                  : "https://...logic.azure.com/workflows/...",
              )}
              className="text-sm font-mono"
            />
          </Field>
        )}

        {draft.type === "gotify" && (
          <>
            <Field label={t("channels.gotifyServer")}>
              <Input
                value={draft.url}
                onChange={(event) => set("url", event.target.value)}
                placeholder="https://gotify.example.com"
                className="text-sm font-mono"
              />
            </Field>
            <Field
              label={t("channels.gotifyToken")}
              hint={t("channels.gotifyTokenHint")}
            >
              <PasswordInput
                value={draft.token}
                onChange={(event) => set("token", event.target.value)}
                placeholder={keep("token", "A...")}
                className="h-8 pr-8 text-sm font-mono"
              />
            </Field>
          </>
        )}

        {draft.type === "pushover" && (
          <>
            <Field
              label={t("channels.pushoverToken")}
              hint={t("channels.pushoverTokenHint")}
            >
              <PasswordInput
                value={draft.token}
                onChange={(event) => set("token", event.target.value)}
                placeholder={keep("token", "azGDORePK8gMaC0QOYAMyEEuzJnyUi")}
                className="h-8 pr-8 text-sm font-mono"
              />
            </Field>
            <Field
              label={t("channels.pushoverUser")}
              hint={t("channels.pushoverUserHint")}
            >
              <PasswordInput
                value={draft.userKey}
                onChange={(event) => set("userKey", event.target.value)}
                placeholder={keep("userKey", "uQiRzpo4DXghDmr9QzzfQu27cmVRsG")}
                className="h-8 pr-8 text-sm font-mono"
              />
            </Field>
          </>
        )}

        {draft.type === "matrix" && (
          <>
            <Field label={t("channels.matrixServer")}>
              <Input
                value={draft.url}
                onChange={(event) => set("url", event.target.value)}
                placeholder="https://matrix.org"
                className="text-sm font-mono"
              />
            </Field>
            <Field
              label={t("channels.matrixRoom")}
              hint={t("channels.matrixRoomHint")}
            >
              <Input
                value={draft.roomId}
                onChange={(event) => set("roomId", event.target.value)}
                placeholder="!abcdef:matrix.org"
                className="text-sm font-mono"
              />
            </Field>
            <Field
              label={t("channels.matrixToken")}
              hint={t("channels.matrixTokenHint")}
            >
              <PasswordInput
                value={draft.token}
                onChange={(event) => set("token", event.target.value)}
                placeholder={keep("token", "syt_...")}
                className="h-8 pr-8 text-sm font-mono"
              />
            </Field>
          </>
        )}

        {draft.type === "email" && (
          <Field label={t("channels.emailTo")} hint={t("channels.emailHint")}>
            <Input
              value={draft.to}
              onChange={(event) => set("to", event.target.value)}
              placeholder="ops@example.com"
              className="text-sm"
            />
          </Field>
        )}

        {canReachPrivate && (
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-xs font-medium">
                {t("channels.privateNetwork")}
              </span>
              <span className="text-[10px] text-muted-foreground">
                {t("channels.privateNetworkHint")}
              </span>
            </div>
            <Switch
              checked={draft.allowPrivateNetwork}
              onCheckedChange={(checked) => set("allowPrivateNetwork", checked)}
            />
          </div>
        )}
      </div>
    </InlineView>
  );
}
