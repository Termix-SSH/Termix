import { useId } from "react";
import { useTranslation } from "@/app-api";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { ToolbarSelect } from "@/components/panel-layout";
import { PasswordInput } from "@/components/password-input";
import { Textarea } from "@/components/textarea";
import {
  CREATABLE_CHANNEL_TYPES,
  LINKED_CHANNEL_TYPES,
  type ChannelType,
} from "../../../types/alerts/types.js";
import { CHANNEL_FORMS } from "./channel-fields";
import { DeliveryTimes, SwitchRow } from "./DeliveryTimes";
import type { useChannelDraft } from "./use-channel-draft";

/** The fields of one channel. The caller pins Save under it. */
export function ChannelForm({
  state,
  emailAvailable,
}: {
  state: ReturnType<typeof useChannelDraft>;
  emailAvailable: boolean;
}) {
  const { t } = useTranslation();
  const { draft, set, pickType, keep, error } = state;
  const id = useId();

  return (
    <div className="flex flex-col gap-3 p-4">
      {error && <ErrorLine>{error}</ErrorLine>}
      <FormRow label={t("channels.name")} htmlFor={`${id}-name`}>
        <Input
          id={`${id}-name`}
          value={draft.name}
          onChange={(event) => set("name", event.target.value)}
        />
      </FormRow>
      {LINKED_CHANNEL_TYPES.includes(draft.type) ? (
        <FormRow
          label={t("channels.type")}
          hint={t(
            draft.type === "mobile"
              ? "settings.mobileHint"
              : "settings.browserHint",
          )}
        >
          <span className="flex min-h-control items-center">
            {draft.type === "mobile"
              ? t("settings.group.mobile")
              : t("channels.types.webpush")}
          </span>
        </FormRow>
      ) : (
        <FormRow
          label={t("channels.type")}
          error={
            draft.type === "email" && !emailAvailable
              ? t("channels.emailUnavailable")
              : undefined
          }
        >
          <ToolbarSelect<ChannelType>
            label={t("channels.type")}
            value={draft.type}
            onChange={pickType}
            options={CREATABLE_CHANNEL_TYPES.map((type) => ({
              value: type,
              label: t(`channels.types.${type}`),
            }))}
            className="self-start"
          />
        </FormRow>
      )}
      {draft.type === "webhook" && (
        <FormRow label={t("channels.method")}>
          <ToolbarSelect<"POST" | "PUT">
            label={t("channels.method")}
            value={draft.method}
            onChange={(method) => set("method", method)}
            options={[
              { value: "POST", label: "POST" },
              { value: "PUT", label: "PUT" },
            ]}
            className="self-start font-mono"
          />
        </FormRow>
      )}
      {CHANNEL_FORMS[draft.type].fields.map((field) => {
        const placeholder = field.keep
          ? keep(field.key, field.placeholder)
          : field.placeholder;
        const font = field.plain ? undefined : "font-mono";
        return (
          <FormRow
            key={field.key}
            label={t(field.label)}
            htmlFor={`${id}-${field.key}`}
            hint={field.hint ? t(field.hint) : undefined}
          >
            {field.rows ? (
              <Textarea
                id={`${id}-${field.key}`}
                value={draft[field.key]}
                onChange={(event) => set(field.key, event.target.value)}
                placeholder={placeholder}
                rows={field.rows}
                className={font}
              />
            ) : field.secret ? (
              <PasswordInput
                id={`${id}-${field.key}`}
                value={draft[field.key]}
                onChange={(event) => set(field.key, event.target.value)}
                placeholder={placeholder}
                className={font}
              />
            ) : (
              <Input
                id={`${id}-${field.key}`}
                value={draft[field.key]}
                onChange={(event) => set(field.key, event.target.value)}
                placeholder={placeholder}
                className={font}
              />
            )}
          </FormRow>
        );
      })}
      {CHANNEL_FORMS[draft.type].privateNetwork && (
        <SwitchRow
          label={t("channels.privateNetwork")}
          hint={t("channels.privateNetworkHint")}
          checked={draft.allowPrivateNetwork}
          onChange={(checked) => set("allowPrivateNetwork", checked)}
        />
      )}
      <DeliveryTimes
        quiet={draft.quiet}
        summary={draft.summary}
        onQuiet={(quiet) => set("quiet", quiet)}
        onSummary={(summary) => set("summary", summary)}
      />
      <SwitchRow
        label={t("channels.enabled")}
        checked={draft.enabled}
        onChange={(checked) => set("enabled", checked)}
      />
    </div>
  );
}
