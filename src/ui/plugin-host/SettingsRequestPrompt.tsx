/* eslint-disable react-refresh/only-export-components */
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { SlidersHorizontal } from "lucide-react";
import type {
  SettingsChangeRequest,
  SettingsChangeResult,
} from "@termix-ssh/plugin-sdk/frontend";
import {
  getPluginAdminSettings,
  getPluginUserSettings,
  isRedactedSecret,
  PluginSettingsValidationError,
  updatePluginAdminSettings,
  updatePluginUserSettings,
  type PluginSettingsField,
  type PluginSummary,
} from "@/api/plugins-api";
import { pluginKey, pluginName } from "@/lib/plugin-i18n";
import { cn } from "@/lib/utils";
import { PanePrompt } from "@/components/surface/surface-scope";
import {
  PROMPT_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import { getPluginStoreState } from "./plugin-store";

/**
 * A plugin asks the person to change a plugin's settings, its own or another
 * one's. The shell draws what changes itself, so the asking plugin cannot
 * misstate it, and saves with the person's session through the settings
 * routes, whose permission checks, validators and audit row all apply.
 */

const MAX_KEYS = 50;
const MAX_JSON = 100_000;
const MAX_REASON = 500;
const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

type Scope = SettingsChangeRequest["scope"];

interface Pending {
  from: string;
  target: PluginSummary;
  scope: Scope;
  fields: PluginSettingsField[];
  values: Record<string, unknown>;
  reason?: string;
  now: Record<string, unknown>;
  resolve: (result: SettingsChangeResult) => void;
}

let pending: Pending | null = null;
/** Set from the first check until the prompt is answered: one at a time. */
let busy = false;
let mounted = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function errorText(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { error?: unknown } } })
    ?.response?.data;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

/** The request as plain data, or why it is not one. */
function readRequest(
  request: unknown,
):
  | {
      plugin: string;
      scope: Scope;
      values: Record<string, unknown>;
      reason?: string;
    }
  | { error: string } {
  if (!request || typeof request !== "object") return { error: "Bad request" };
  const { plugin, scope, values, reason } = request as Record<string, unknown>;
  if (typeof plugin !== "string" || !PLUGIN_ID.test(plugin)) {
    return { error: "Bad plugin id" };
  }
  if (scope !== "admin" && scope !== "user") {
    return { error: 'Scope must be "admin" or "user"' };
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    return { error: "Values must be an object of settings" };
  }
  let json: string;
  try {
    json = JSON.stringify(values);
  } catch {
    return { error: "Values must be plain data" };
  }
  if (json.length > MAX_JSON) return { error: "Too many settings at once" };
  const copy = JSON.parse(json) as Record<string, unknown>;
  const count = Object.keys(copy).length;
  if (count === 0 || count > MAX_KEYS) {
    return { error: `Ask for 1 to ${MAX_KEYS} settings` };
  }
  return {
    plugin,
    scope,
    values: copy,
    reason:
      typeof reason === "string" && reason.trim()
        ? reason.trim().slice(0, MAX_REASON)
        : undefined,
  };
}

/**
 * Shows the prompt for `from`'s request and resolves once the person
 * answered it. Never throws: a request the shell refuses resolves with
 * `error` or `errors` and shows nothing.
 */
export async function requestSettingsChange(
  from: string,
  request: unknown,
): Promise<SettingsChangeResult> {
  if (mounted === 0) return { ok: false, error: "Not available here" };
  if (busy) return { ok: false, error: "Another settings request is open" };
  const asked = readRequest(request);
  if ("error" in asked) return { ok: false, error: asked.error };

  const target = getPluginStoreState().records.get(asked.plugin)?.summary;
  if (!target) return { ok: false, error: "No such plugin" };
  const fields = target.contributes?.settings?.[asked.scope] ?? [];
  const errors: Record<string, string> = {};
  for (const key of Object.keys(asked.values)) {
    if (!fields.some((field) => field.key === key)) {
      errors[key] = "Not a settings field this plugin declares";
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  busy = true;
  let now: Record<string, unknown>;
  try {
    now =
      asked.scope === "admin"
        ? await getPluginAdminSettings(asked.plugin)
        : await getPluginUserSettings(asked.plugin);
  } catch (error) {
    busy = false;
    return {
      ok: false,
      error: errorText(error, "Could not read the plugin's settings"),
    };
  }
  if (mounted === 0) {
    busy = false;
    return { ok: false, error: "Not available here" };
  }
  return new Promise<SettingsChangeResult>((resolve) => {
    pending = { from, target, fields, now, ...asked, resolve };
    emit();
  });
}

function settle(result: SettingsChangeResult) {
  const current = pending;
  pending = null;
  busy = false;
  emit();
  current?.resolve(result);
}

function usePending(): Pending | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
    () => null,
  );
}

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

function sameValue(
  field: PluginSettingsField,
  now: unknown,
  next: unknown,
): boolean {
  if (field.type === "secret") return isRedactedSecret(next);
  return JSON.stringify(now) === JSON.stringify(next);
}

function SettingsRequestCard({ request }: { request: Pending }) {
  const { t } = useTranslation();
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const { target, scope } = request;
  const fromSummary = getPluginStoreState().records.get(request.from)?.summary;
  const from = fromSummary ? pluginName(t, fromSummary) : request.from;
  const targetName = pluginName(t, target);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (!saving) settle({ ok: false, cancelled: true });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [saving]);

  async function apply() {
    setSaving(true);
    try {
      const saved =
        scope === "admin"
          ? await updatePluginAdminSettings(target.id, request.values)
          : await updatePluginUserSettings(target.id, request.values);
      // Only what was asked: the plugin learns nothing else about the target.
      const values = Object.fromEntries(
        Object.keys(request.values).map((key) => [key, saved[key]]),
      );
      settle({ ok: true, values });
    } catch (error) {
      if (error instanceof PluginSettingsValidationError) {
        settle({ ok: false, errors: error.errors });
      } else {
        settle({
          ok: false,
          error: errorText(error, "Could not save the plugin's settings"),
        });
      }
    }
  }

  const cancel = () => {
    if (!saving) settle({ ok: false, cancelled: true });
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
        icon={<SlidersHorizontal className="size-4" />}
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
              disabled={saving}
              className={PROMPT_PRIMARY_BUTTON}
              data-settings-request-apply
            >
              {t("plugins.settingsRequest.apply")}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-xs">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-foreground">{targetName}</span>
            <span className="font-mono text-muted-foreground">{target.id}</span>
            <span className="border border-border px-1.5 py-0.5 text-muted-foreground">
              {t(`plugins.settingsRequest.scope.${scope}`)}
            </span>
          </p>
          {request.reason && (
            <div className="border-l-2 border-border pl-2">
              <p className="text-muted-foreground">
                {t("plugins.settingsRequest.reason", { from })}
              </p>
              <p className="whitespace-pre-wrap break-words text-foreground">
                {request.reason}
              </p>
            </div>
          )}
          <ul className="flex max-h-[50vh] flex-col divide-y divide-border overflow-y-auto border border-border">
            {Object.entries(request.values).map(([key, next]) => {
              const field = request.fields.find((entry) => entry.key === key)!;
              const now = request.now[key];
              const same = sameValue(field, now, next);
              return (
                <li
                  key={key}
                  className="flex flex-col gap-1 p-2"
                  data-settings-request-field={key}
                >
                  <p className="flex flex-wrap items-center gap-x-2">
                    <span className="font-medium text-foreground">
                      {field.labelKey
                        ? t(pluginKey(target.id, field.labelKey), {
                            defaultValue: key,
                          })
                        : key}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      {key}
                    </span>
                    {same && (
                      <span className="text-muted-foreground">
                        {t("plugins.settingsRequest.noChange")}
                      </span>
                    )}
                  </p>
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
          "max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono",
          muted ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {text}
      </pre>
    </div>
  );
}

/** Mounted once by the shell; shows nothing until a plugin asks. */
export function SettingsRequestPromptHost() {
  const request = usePending();
  useEffect(() => {
    mounted++;
    return () => {
      mounted--;
      if (mounted === 0) settle({ ok: false, cancelled: true });
    };
  }, []);
  return request ? <SettingsRequestCard request={request} /> : null;
}
