import { useEffect, useSyncExternalStore } from "react";
import type { SettingsChangeRequest, SettingsChangeResult } from "@/app-api";
import {
  getPluginAdminSettings,
  getPluginUserSettings,
  type PluginSettingsField,
  type PluginSummary,
} from "@/api/plugins-api";
import { createListeners } from "@/lib/listeners";
import { getPluginStoreState } from "./plugin-store";

/**
 * A plugin asks the person to change a plugin's settings, its own or another
 * one's. The shell draws what changes itself (SettingsRequestPrompt), so the
 * asking plugin cannot misstate it, and saves with the person's session
 * through the settings routes, whose checks and audit row all apply.
 */

const MAX_KEYS = 50;
const MAX_JSON = 100_000;
const MAX_REASON = 500;
const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

type Scope = SettingsChangeRequest["scope"];

export interface PendingSettingsRequest {
  from: string;
  target: PluginSummary;
  scope: Scope;
  fields: PluginSettingsField[];
  values: Record<string, unknown>;
  reason?: string;
  now: Record<string, unknown>;
  resolve: (result: SettingsChangeResult) => void;
}

let pending: PendingSettingsRequest | null = null;
/** Set from the first check until the prompt is answered: one at a time. */
let busy = false;
let mounted = 0;
const listeners = createListeners();

export function errorText(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { error?: unknown } } })
    ?.response?.data;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

/** The request as plain data, or why it is not one. */
function readRequest(request: unknown):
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
    listeners.emit();
  });
}

export function settleSettingsRequest(result: SettingsChangeResult) {
  const current = pending;
  pending = null;
  busy = false;
  listeners.emit();
  current?.resolve(result);
}

/** The request to show, for the shell that mounts the prompt. */
export function useSettingsRequest(): PendingSettingsRequest | null {
  useEffect(() => {
    mounted++;
    return () => {
      mounted--;
      if (mounted === 0) {
        settleSettingsRequest({ ok: false, cancelled: true });
      }
    };
  }, []);
  return useSyncExternalStore(
    listeners.subscribe,
    () => pending,
    () => null,
  );
}
