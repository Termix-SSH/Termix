import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { isRedactedSecret, type PluginSettingsField } from "@/api/plugins-api";
import { pluginKey, pluginName } from "@/lib/plugin-i18n";
import { cn } from "@/lib/utils";
import { PanePrompt } from "@/components/surface/surface-scope";
import { Badge } from "@/components/badge";
import { SlidersIcon } from "@/components/icons";
import {
  PROMPT_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import { getPluginStoreState } from "@/registry/plugin-store";
import {
  saveSettingsRequest,
  settleSettingsRequest,
  type PendingSettingsRequest,
} from "./settings-request";
import {
  asList,
  diffLists,
  itemKey,
  takesListEdit,
  type ListDiff,
} from "@/types/settings-list-edits";

const ARM_MS = 500;

/** A JSON field's secretKeys, hidden wherever they sit in the value. */
function hideSecretKeys(value: unknown, keys: string[]): unknown {
  if (Array.isArray(value)) return value.map((v) => hideSecretKeys(v, keys));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      keys.includes(key) ? "••••••" : hideSecretKeys(inner, keys),
    ]),
  );
}

type Translate = ReturnType<typeof useTranslation>["t"];

/** One value as the settings screen would show it, as text. */
function shownValue(
  t: Translate,
  pluginId: string,
  field: PluginSettingsField,
  value: unknown,
  side: "now" | "new",
): string {
  if (field.type === "secret") {
    if (isRedactedSecret(value)) {
      if (side === "new") return t("plugins.settingsRequest.secretKept");
      return value.set
        ? t("plugins.settingsRequest.secretSet")
        : t("plugins.settingsRequest.secretNotSet");
    }
    if (value === undefined || value === null || value === "") {
      return side === "new"
        ? t("plugins.settingsRequest.secretCleared")
        : t("plugins.settingsRequest.secretNotSet");
    }
    return side === "new"
      ? t("plugins.settingsRequest.secretNew")
      : t("plugins.settingsRequest.secretSet");
  }
  if (value === undefined || value === null) {
    return t("plugins.settingsRequest.notSet");
  }
  const option = (raw: unknown) => {
    const found = field.options?.find((entry) => entry.value === raw);
    return found
      ? t(pluginKey(pluginId, found.labelKey), { defaultValue: String(raw) })
      : String(raw);
  };
  if (field.type === "boolean" && typeof value === "boolean") {
    return value
      ? t("plugins.settingsRequest.on")
      : t("plugins.settingsRequest.off");
  }
  if (field.type === "select") return option(value);
  if (field.type === "multiselect" && Array.isArray(value)) {
    return value.length
      ? value.map(option).join(", ")
      : t("plugins.settingsRequest.empty");
  }
  if (typeof value === "string") {
    return value === "" ? t("plugins.settingsRequest.empty") : value;
  }
  if (typeof value === "object") {
    return JSON.stringify(
      hideSecretKeys(value, field.secretKeys ?? []),
      null,
      2,
    );
  }
  return String(value);
}

/** One item of a list field, as one line of text. */
function itemText(
  t: Translate,
  pluginId: string,
  field: PluginSettingsField,
  item: unknown,
): string {
  if (field.type === "multiselect") {
    const found = field.options?.find((entry) => entry.value === item);
    if (found) {
      return t(pluginKey(pluginId, found.labelKey), {
        defaultValue: String(item),
      });
    }
  }
  if (typeof item === "string") return item;
  return JSON.stringify(hideSecretKeys(item, field.secretKeys ?? [])) ?? "";
}

/**
 * What changes in a list field, when the value now and the new one are both
 * lists: an edit, or a whole new list for a list, multiselect or JSON field.
 * `same`: the same items in the same order, also when the value now is
 * still the text a textarea saved.
 */
function listChange(
  field: PluginSettingsField,
  now: unknown,
  next: unknown,
): { diff: ListDiff; same: boolean } | null {
  if (!takesListEdit(field) || !Array.isArray(next)) return null;
  const before = asList(field, now);
  if (!before) return null;
  return {
    diff: diffLists(before, next),
    same: itemKey(before) === itemKey(next),
  };
}

function sameValue(
  field: PluginSettingsField,
  now: unknown,
  next: unknown,
): boolean {
  if (field.type === "secret") return isRedactedSecret(next);
  return JSON.stringify(now) === JSON.stringify(next);
}

/** The shell shows it while a request is open. */
export default function SettingsRequestPrompt({
  request,
}: {
  request: PendingSettingsRequest;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  // A click meant for the plugin must not land on Apply as this opens.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(timer);
  }, []);
  const { target, scope } = request;
  const fromSummary = getPluginStoreState().records.get(request.from)?.summary;
  const from = fromSummary ? pluginName(t, fromSummary) : request.from;
  const targetName = pluginName(t, target);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (!saving) settleSettingsRequest({ ok: false, cancelled: true });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [saving]);

  async function apply() {
    setSaving(true);
    settleSettingsRequest(await saveSettingsRequest(request));
  }

  const cancel = () => {
    if (!saving) settleSettingsRequest({ ok: false, cancelled: true });
  };

  return (
    <div className="fixed inset-0 z-500" data-settings-request={target.id}>
      <PanePrompt
        open
        title={t("plugins.settingsRequest.title")}
        titleId={titleId}
        className="max-w-lg"
        description={t("plugins.settingsRequest.asks", {
          from,
          target: targetName,
        })}
        icon={<SlidersIcon />}
        onCancel={cancel}
        actions={
          <>
            <button
              type="button"
              onClick={cancel}
              disabled={saving}
              className={PROMPT_BUTTON}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={() => void apply()}
              disabled={saving || !armed}
              className={PROMPT_PRIMARY_BUTTON}
              data-settings-request-apply
            >
              {t("plugins.settingsRequest.apply")}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-small">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-strong text-foreground">{targetName}</span>
            <span className="font-mono text-muted-foreground">{target.id}</span>
            <Badge>{t(`plugins.settingsRequest.scope.${scope}`)}</Badge>
          </p>
          {request.reason && (
            <div>
              <p className="text-muted-foreground">
                {t("plugins.settingsRequest.reason", { from })}
              </p>
              <p className="whitespace-pre-wrap break-words text-foreground">
                {request.reason}
              </p>
            </div>
          )}
          <ul className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
            {Object.entries(request.next).map(([key, next]) => {
              const field = request.fields.find((entry) => entry.key === key)!;
              const now = request.now[key];
              const same = sameValue(field, now, next);
              const change = listChange(field, now, next);
              if (change) {
                return (
                  <ListFieldChange
                    key={key}
                    pluginId={target.id}
                    field={field}
                    now={now}
                    next={next}
                    same={same || change.same}
                    change={change.diff}
                  />
                );
              }
              return (
                <li
                  key={key}
                  className="flex flex-col gap-1"
                  data-settings-request-field={key}
                >
                  <FieldTitle pluginId={target.id} field={field} same={same} />
                  <ValueLine
                    label={t("plugins.settingsRequest.now")}
                    text={shownValue(t, target.id, field, now, "now")}
                    muted
                  />
                  {!same && (
                    <ValueLine
                      label={t("plugins.settingsRequest.new")}
                      text={shownValue(t, target.id, field, next, "new")}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-muted-foreground">
            {t("plugins.settingsRequest.asYou")}
          </p>
        </div>
      </PanePrompt>
    </div>
  );
}

function FieldTitle({
  pluginId,
  field,
  same,
}: {
  pluginId: string;
  field: PluginSettingsField;
  same: boolean;
}) {
  const { t } = useTranslation();
  return (
    <p className="flex flex-wrap items-center gap-x-2">
      <span className="font-strong text-foreground">
        {field.labelKey
          ? t(pluginKey(pluginId, field.labelKey), {
              defaultValue: field.key,
            })
          : field.key}
      </span>
      <span className="font-mono text-muted-foreground">{field.key}</span>
      {same && (
        <span className="text-muted-foreground">
          {t("plugins.settingsRequest.noChange")}
        </span>
      )}
    </p>
  );
}

/**
 * A list field shows only what changes: a line per added and per removed
 * item, and how many others stay. Show all opens both whole lists.
 */
function ListFieldChange({
  pluginId,
  field,
  now,
  next,
  same,
  change,
}: {
  pluginId: string;
  field: PluginSettingsField;
  now: unknown;
  next: unknown;
  same: boolean;
  change: ListDiff;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const listId = useId();
  const reordered =
    !same && change.added.length === 0 && change.removed.length === 0;
  return (
    <li className="flex flex-col gap-1" data-settings-request-field={field.key}>
      <FieldTitle pluginId={pluginId} field={field} same={same} />
      {!same && (
        <ul className="flex flex-col font-mono" data-settings-request-diff>
          {change.added.map((item, index) => (
            <ItemLine
              key={`+${index}`}
              sign="+"
              label={t("plugins.settingsRequest.added")}
              text={itemText(t, pluginId, field, item)}
            />
          ))}
          {change.removed.map((item, index) => (
            <ItemLine
              key={`-${index}`}
              sign="-"
              label={t("plugins.settingsRequest.removed")}
              text={itemText(t, pluginId, field, item)}
            />
          ))}
        </ul>
      )}
      {reordered && (
        <p className="text-muted-foreground">
          {t("plugins.settingsRequest.orderChanges")}
        </p>
      )}
      {!same && !reordered && change.kept > 0 && (
        <p className="text-muted-foreground" data-settings-request-kept>
          {t("plugins.settingsRequest.othersKept", { count: change.kept })}
        </p>
      )}
      <button
        type="button"
        className="self-start text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        aria-expanded={all}
        aria-controls={listId}
        onClick={() => setAll((open) => !open)}
        data-settings-request-show-all
      >
        {all
          ? t("plugins.settingsRequest.hideAll")
          : t("plugins.settingsRequest.showAll")}
      </button>
      {all && (
        <div id={listId} className="flex flex-col gap-1">
          <ValueLine
            label={t("plugins.settingsRequest.now")}
            text={shownValue(t, pluginId, field, now, "now")}
            muted
          />
          {!same && (
            <ValueLine
              label={t("plugins.settingsRequest.new")}
              text={shownValue(t, pluginId, field, next, "new")}
            />
          )}
        </div>
      )}
    </li>
  );
}

function ItemLine({
  sign,
  label,
  text,
}: {
  sign: "+" | "-";
  label: string;
  text: string;
}) {
  return (
    <li
      className={cn(
        "grid grid-cols-[1rem_1fr] gap-1",
        sign === "+" ? "text-foreground" : "text-muted-foreground",
      )}
      data-settings-request-item={sign === "+" ? "added" : "removed"}
    >
      <span aria-hidden>{sign}</span>
      <span className="sr-only">{label}</span>
      <span className={cn("break-all", sign === "-" && "line-through")}>
        {text}
      </span>
    </li>
  );
}

function ValueLine({
  label,
  text,
  muted,
}: {
  label: string;
  text: string;
  muted?: boolean;
}) {
  return (
    <div className="grid grid-cols-[3rem_1fr] gap-2">
      <span className="text-muted-foreground">{label}</span>
      <pre
        className={cn(
          "max-h-[25vh] overflow-auto whitespace-pre-wrap break-all font-mono",
          muted ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {text}
      </pre>
    </div>
  );
}
