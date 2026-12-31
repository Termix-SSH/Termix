import { useEffect, useSyncExternalStore } from "react";
import type { SettingsChangeRequest, SettingsChangeResult } from "@/app-api";
import {
  getPluginAdminSettings,
  getPluginUserSettings,
  PluginSettingsValidationError,
  updatePluginAdminSettings,
  updatePluginUserSettings,
  type PluginSettingsField,
  type PluginSummary,
} from "@/api/plugins-api";
import { createListeners } from "@/lib/listeners";
import { getPluginStoreState } from "@/registry/plugin-store";
import {
  applyListEdits,
  asList,
  diffLists,
  editProblem,
  takesListEdit,
  type ListEdit,
} from "@/types/settings-list-edits";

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
  /** Full values as asked. */
  values: Record<string, unknown>;
  /** List edits as asked. */
  edits: Record<string, ListEdit>;
  /** Every asked key's new value: `values`, and each edit made on `now`. */
  next: Record<string, unknown>;
  reason?: string;
  now: Record<string, unknown>;
  resolve: (result: SettingsChangeResult) => void;
}

let pending: PendingSettingsRequest | null = null;
/** Set from the first check until the prompt is answered: one at a time. */
let busy = false;
let mounted = 0;
const listeners = createListeners();

function errorText(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { error?: unknown } } })
    ?.response?.data;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

type ReadRequest =
  | {
      plugin: string;
      scope: Scope;
      values: Record<string, unknown>;
      edits: Record<string, ListEdit>;
      reason?: string;
    }
  | { error: string }
  | { errors: Record<string, string> };

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** The request as plain data, or why it is not one. */
function readRequest(request: unknown): ReadRequest {
  if (!request || typeof request !== "object") return { error: "Bad request" };
  const { plugin, scope, values, edits, reason } = request as Record<
    string,
    unknown
  >;
  if (typeof plugin !== "string" || !PLUGIN_ID.test(plugin)) {
    return { error: "Bad plugin id" };
  }
  if (scope !== "admin" && scope !== "user") {
    return { error: 'Scope must be "admin" or "user"' };
  }
  if (values !== undefined && !isObject(values)) {
    return { error: "Values must be an object of settings" };
  }
  if (edits !== undefined && !isObject(edits)) {
    return { error: "Edits must be an object of list edits" };
  }
  if (values === undefined && edits === undefined) {
    return { error: "Ask for values or edits" };
  }
  let json: string;
  try {
    json = JSON.stringify({ values: values ?? {}, edits: edits ?? {} });
  } catch {
    return { error: "Values must be plain data" };
  }
  if (json.length > MAX_JSON) return { error: "Too many settings at once" };
  const copy = JSON.parse(json) as {
    values: Record<string, unknown>;
    edits: Record<string, ListEdit>;
  };
  const count =
    Object.keys(copy.values).length + Object.keys(copy.edits).length;
  if (count === 0 || count > MAX_KEYS) {
    return { error: `Ask for 1 to ${MAX_KEYS} settings` };
  }
  const errors: [string, string][] = [];
  for (const [key, edit] of Object.entries(copy.edits)) {
    const problem = Object.hasOwn(copy.values, key)
      ? "In both values and edits"
      : editProblem(edit);
    if (problem) errors.push([key, problem]);
  }
  if (errors.length > 0) return { errors: Object.fromEntries(errors) };
  return {
    plugin,
    scope,
    values: copy.values,
    edits: copy.edits,
    reason:
      typeof reason === "string" && reason.trim()
        ? reason.trim().slice(0, MAX_REASON)
        : undefined,
  };
}

function readSettings(scope: Scope, plugin: string) {
  return scope === "admin"
    ? getPluginAdminSettings(plugin)
    : getPluginUserSettings(plugin);
}

/** The asked keys the target does not declare, or that take no list edit. */
function fieldProblems(
  fields: PluginSettingsField[],
  values: Record<string, unknown>,
  edits: Record<string, ListEdit>,
): [string, string][] {
  const errors: [string, string][] = [];
  for (const key of [...Object.keys(values), ...Object.keys(edits)]) {
    const field = fields.find((entry) => entry.key === key);
    if (!field) {
      errors.push([key, "Not a settings field this plugin declares"]);
    } else if (Object.hasOwn(edits, key) && !takesListEdit(field)) {
      errors.push([key, "Not a list setting"]);
    }
  }
  return errors;
}

/**
 * Each edit cut down to what it changes on the values the prompt shows, so
 * the save can do nothing the person did not see.
 */
function shownEdits(
  fields: PluginSettingsField[],
  now: Record<string, unknown>,
  next: Record<string, unknown>,
  edits: Record<string, ListEdit>,
): Record<string, ListEdit> {
  const shown: [string, ListEdit][] = [];
  for (const key of Object.keys(edits)) {
    const field = fields.find((entry) => entry.key === key)!;
    const { added, removed } = diffLists(
      asList(field, now[key]) ?? [],
      next[key] as unknown[],
    );
    if (added.length > 0 || removed.length > 0) {
      shown.push([key, { add: added, remove: removed }]);
    }
  }
  return Object.fromEntries(shown);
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
  if ("errors" in asked) return { ok: false, errors: asked.errors };

  const target = getPluginStoreState().records.get(asked.plugin)?.summary;
  if (!target) return { ok: false, error: "No such plugin" };
  const fields = target.contributes?.settings?.[asked.scope] ?? [];
  const errors = fieldProblems(fields, asked.values, asked.edits);
  if (errors.length > 0) {
    return { ok: false, errors: Object.fromEntries(errors) };
  }

  busy = true;
  let now: Record<string, unknown>;
  try {
    now = await readSettings(asked.scope, asked.plugin);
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
  const edited = applyListEdits(fields, now, asked.edits);
  if ("errors" in edited) {
    busy = false;
    return { ok: false, errors: edited.errors };
  }
  const next = { ...asked.values, ...edited.values };
  return new Promise<SettingsChangeResult>((resolve) => {
    const edits = shownEdits(fields, now, next, asked.edits);
    pending = { from, target, fields, now, next, ...asked, edits, resolve };
    listeners.emit();
  });
}

/**
 * Saves an open request with the person's session, through the same routes
 * and checks as the settings screen. The server makes each list edit on the
 * value it has then, so an item someone added meanwhile stays. Hands back
 * only the keys asked in `values`: an edited list holds items the asking
 * plugin never sent and may not read.
 */
export async function saveSettingsRequest(
  request: PendingSettingsRequest,
): Promise<SettingsChangeResult> {
  const { target, scope, values, edits } = request;
  const body =
    Object.keys(edits).length > 0 ? { ...values, _edits: edits } : values;
  try {
    const saved =
      scope === "admin"
        ? await updatePluginAdminSettings(target.id, body)
        : await updatePluginUserSettings(target.id, body);
    return {
      ok: true,
      values: Object.fromEntries(
        Object.keys(values).map((key) => [key, saved[key]]),
      ),
    };
  } catch (error) {
    if (error instanceof PluginSettingsValidationError) {
      return { ok: false, errors: error.errors };
    }
    return {
      ok: false,
      error: errorText(error, "Could not save the plugin's settings"),
    };
  }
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
