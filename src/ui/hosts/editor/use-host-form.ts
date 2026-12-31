import { hostsChanged } from "@/lib/change-events";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { createSSHHost, updateSSHHost } from "@/api/ssh-host-management-api";
import type { SSHHostWithStatus } from "@/api/types";
import {
  getHostDefaultsLevel,
  previewHostDefaultsLevel,
  resolveHostDefaults,
  saveHostDefaultsLevel,
  waitForDefaultsJob,
  type HostDefaultsChange,
  type HostDefaultsTarget,
} from "@/api/host-defaults-api";
import { updatePluginHostSettings } from "@/api/plugins-api";
import {
  getHostForEdit,
  adminCreateUserHost,
  adminUpdateUserHost,
} from "@/api/admin-user-data-api";
import { mergeEdits } from "@/edit-conflict/merge";
import { saveMerged } from "@/edit-conflict/save";
import { useConflict } from "@/edit-conflict/use-conflict";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { sshHostToHost } from "@/sidebar/HostManagerData";

import { useConfirm } from "@/components/surface/surface-hooks";
import type { HostDefaultsContextValue } from "@/contexts/host-defaults";
import { useEditorDefaultKeys } from "@/sidebar/host-defaults/catalog";
import {
  hostProtocolFlags,
  withProtocolSettings,
  type HostProtocols,
} from "@/registry/host-protocols";
import type { ResolvedHostDefault } from "@/types/host-defaults";
import type { HostTemplate } from "@/types/host-templates";
import type { SSHHost } from "@/types";
import type { Host } from "@/types/ui-types";
import type { HostDraft } from "@/app-api";
import {
  applyDefaultToForm,
  changedKeys,
  classifyForm,
  draftOwnKeys,
  formValueForKey,
  isOwnDefault,
  ownDefaultKeys,
  changedPluginValues,
  ownPluginValues,
  withAllNamespaces,
  withOwnKeys,
  withoutOwnKey,
} from "./form-mapping";
import {
  applyHostDraft,
  buildHostEditorPayload,
  createHostEditorForm,
  draftProtocolFlags,
  omitOwnerSshAuthFromSharedEdit,
  type HostEditorForm,
} from "./host-form-data";
import { hostEditShape, type HostEdit } from "./host-edit-shape";
import { fillFromTemplate, type TemplateFill } from "./template-fill";
import { canEditHost } from "./host-permissions";
import { validateHostForm } from "./host-validation";

/** A host the server sent, as the form holds it. */
function hostEditOf(raw: unknown): HostEdit {
  const host = sshHostToHost(raw as SSHHostWithStatus);
  return {
    form: createHostEditorForm(host),
    protocols: hostProtocolFlags(host),
  };
}

export interface HostFormOptions {
  host: Host | null;
  draft?: HostDraft;
  /** Works on another user's host through the admin routes. */
  adminTargetUserId?: string;
  /** Edits a level of host defaults instead of a host. */
  defaultsTarget?: HostDefaultsTarget;
}

/**
 * The state behind adding and editing a host: the form, which connection
 * types are on, which values follow host defaults, and saving. Add host and
 * Edit host share it, so More options keeps what was typed.
 */
export function useHostForm({
  host,
  draft,
  adminTargetUserId,
  defaultsTarget,
}: HostFormOptions) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const defaultKeys = useEditorDefaultKeys();
  const trackedKeys = useRef<string[]>([]);
  trackedKeys.current = [...defaultKeys.keys()];
  const defaultsMode = !!defaultsTarget;

  const [form, setForm] = useState<HostEditorForm>(() => {
    const initial = applyHostDraft(
      createHostEditorForm(host),
      host ? undefined : draft,
    );
    if (defaultsTarget) return { ...initial, username: "" };
    return host
      ? initial
      : { ...initial, defaultOverrides: draftOwnKeys(draft) };
  });
  const [protocols, setProtocols] = useState<HostProtocols>(() => {
    if (!defaultsTarget) {
      const flags = hostProtocolFlags(host);
      return host ? flags : draftProtocolFlags(draft, flags);
    }
    // Every type counts as on, so every section with defaults shows.
    const all = hostProtocolFlags(null);
    for (const key of Object.keys(all)) all[key] = true;
    return all;
  });
  const [resolved, setResolved] = useState<Record<string, ResolvedHostDefault>>(
    {},
  );
  const [levelKeys, setLevelKeys] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const plugins = useInstalledPlugins();
  const { ask, question: conflict } = useConflict<HostEdit>();

  // What the form was loaded with, so a save can tell your changes from
  // someone else's.
  const latest = useRef<HostEdit>({ form, protocols });
  latest.current = { form, protocols };
  const base = useRef<HostEdit>(latest.current);
  // Matches no host, so the first save merges when the host never loaded.
  const version = useRef<unknown>({});
  const loading = useRef<Promise<void>>(Promise.resolve());
  const [saves, setSaves] = useState(0);
  const show = (edit: HostEdit) => {
    latest.current = edit;
    setForm(edit.form);
    setProtocols(edit.protocols);
  };

  /** A value the user changed is the host's own from then on. */
  const markOwn = (before: HostEditorForm, after: HostEditorForm) => {
    if (after.defaultOverrides === null) return after;
    const changed = changedKeys(before, after, trackedKeys.current);
    if (changed.length === 0) return after;
    return {
      ...after,
      defaultOverrides: withOwnKeys(after.defaultOverrides, changed),
    };
  };

  const setField = <K extends keyof HostEditorForm>(
    key: K,
    value: HostEditorForm[K],
  ) => {
    setDirty(true);
    setForm((current) => markOwn(current, { ...current, [key]: value }));
  };

  /** Sets several fields at once, from the latest form. */
  const updateForm = (
    patch: (current: Record<string, unknown>) => Record<string, unknown>,
  ) => {
    setDirty(true);
    setForm((current) =>
      markOwn(current, {
        ...current,
        ...patch(current as unknown as Record<string, unknown>),
      } as HostEditorForm),
    );
  };

  const setProtocol = (key: string, on: boolean) => {
    setDirty(true);
    setProtocols((current) => ({ ...current, [key]: on }));
  };

  useEffect(() => {
    let cancelled = false;
    if (defaultsTarget) {
      getHostDefaultsLevel(defaultsTarget)
        .then((data) => {
          if (cancelled) return;
          setResolved(data.inherited);
          setLevelKeys(Object.keys(data.values));
          let next: HostEditorForm = {
            ...createHostEditorForm(null),
            username: "",
          };
          for (const [key, entry] of Object.entries(data.inherited)) {
            next = applyDefaultToForm(next, key, entry.value);
          }
          for (const [key, value] of Object.entries(data.values)) {
            next = applyDefaultToForm(next, key, value);
          }
          setForm({
            ...next,
            defaultOverrides: withOwnKeys({}, Object.keys(data.values)),
          });
        })
        .catch(() => toast.error(t("hostDefaults.loadFailed")));
      return () => {
        cancelled = true;
      };
    }
    if (host) {
      resolveHostDefaults({ hostId: Number(host.id) }, adminTargetUserId)
        .then((values) => {
          if (cancelled) return;
          setResolved(values);
          // A host saved before host defaults: whatever matches follows them.
          setForm((current) =>
            current.defaultOverrides !== null
              ? current
              : {
                  ...current,
                  defaultOverrides: classifyForm(
                    current,
                    values,
                    trackedKeys.current,
                  ),
                },
          );
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads again only for another host or defaults level
  }, [host?.id, defaultsTarget?.level, defaultsTarget?.folderId]);

  const [template, setTemplate] = useState<HostTemplate | null>(null);
  const filled = useRef<TemplateFill | null>(null);
  /** Fills a new host's form from a template, null for an empty host. */
  const pickTemplate = (next: HostTemplate | null) => {
    const { edit, fill } = fillFromTemplate(
      latest.current,
      next?.setup ?? null,
      filled.current,
      resolved,
    );
    filled.current = fill;
    setTemplate(next);
    setDirty(true);
    show(edit);
  };
  /** The picked template was deleted. The form keeps what it filled in. */
  const forgetTemplate = () => {
    filled.current = null;
    setTemplate(null);
  };

  // The list this host came from can be old, so read it once more.
  const loads = !!host && !defaultsTarget && !host.sharedCopy;
  const hostId = Number(host?.id);
  useEffect(() => {
    if (!loads) return;
    let cancelled = false;
    loading.current = getHostForEdit(hostId, adminTargetUserId)
      .then((raw) => {
        if (cancelled) return;
        const now = hostEditOf(raw);
        const merged = mergeEdits(
          hostEditShape,
          base.current,
          latest.current,
          now,
        );
        // Typed over a field that was already old: the save asks about it.
        if (merged.conflicts.length > 0) return;
        base.current = now;
        version.current = (raw as { editVersion?: unknown }).editVersion;
        if (merged.taken.length > 0) show(merged.value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [loads, hostId, adminTargetUserId, saves]);

  // A new host follows the defaults of wherever it is being placed.
  const placement =
    !host && !defaultsTarget
      ? `${form.folder}\u0000${form.parentHostId}`
      : null;
  useEffect(() => {
    if (placement === null) return;
    let cancelled = false;
    resolveHostDefaults(
      {
        folder: form.folder || null,
        parentHostId: form.parentHostId ? Number(form.parentHostId) : null,
      },
      adminTargetUserId,
    )
      .then((values) => {
        if (cancelled) return;
        setResolved(values);
        setForm((current) => {
          let next = current;
          for (const [key, entry] of Object.entries(values)) {
            if (isOwnDefault(current.defaultOverrides, key)) continue;
            next = applyDefaultToForm(next, key, entry.value);
          }
          return next;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- placement covers the folder and parent
  }, [placement]);

  const isAvailable = (fullKey: string) => {
    const entry = defaultKeys.get(fullKey);
    if (!entry) return false;
    return !defaultsTarget || entry.levels.includes(defaultsTarget.level);
  };

  const defaults: HostDefaultsContextValue = {
    mode: defaultsMode ? "defaults" : "host",
    level: defaultsTarget?.level,
    isOwn: (fullKey) =>
      form.defaultOverrides === null ||
      isOwnDefault(form.defaultOverrides, fullKey),
    source: (fullKey) => resolved[fullKey]?.source,
    isAvailable,
    reset: (fullKey) => {
      setDirty(true);
      setForm((current) => {
        const entry = resolved[fullKey];
        const next = entry
          ? applyDefaultToForm(current, fullKey, entry.value)
          : current;
        return {
          ...next,
          defaultOverrides: withoutOwnKey(
            current.defaultOverrides ??
              classifyForm(current, resolved, trackedKeys.current),
            fullKey,
          ),
        };
      });
    },
  };

  // View level shares and locked hosts are read only. Edit level shares may
  // change the host but never its login (the server enforces it too).
  const isShared = !!host?.isShared;
  const lock = host?.lock ?? null;
  const sharedCopy = isShared && !!host?.sharedCopy;
  const readOnly =
    !!lock || (isShared && host !== null && (sharedCopy || !canEditHost(host)));
  const lockLogin = isShared && !readOnly;

  const errors = defaultsMode ? {} : validateHostForm(form, protocols);

  /** Writes each plugin's host values through its own route. */
  const savePluginValues = async (
    hostId: number,
    values: Record<string, Record<string, unknown>> | undefined,
  ) => {
    const saved: Record<string, Record<string, unknown>> = {};
    if (!values || !Number.isInteger(hostId)) return saved;
    for (const [pluginId, fields] of Object.entries(values)) {
      if (!fields || Object.keys(fields).length === 0) continue;
      try {
        saved[pluginId] = await updatePluginHostSettings(
          pluginId,
          hostId,
          fields,
        );
      } catch {
        toast.error(t("settings.pluginSettingsSaveFailed"));
      }
    }
    return saved;
  };

  const saveDefaults = async (): Promise<boolean> => {
    if (!defaultsTarget) return false;
    const own = ownDefaultKeys(form.defaultOverrides).filter(isAvailable);
    const change: HostDefaultsChange = {
      set: Object.fromEntries(
        own.map((key) => [key, formValueForKey(form, key)]),
      ),
      unset: levelKeys.filter((key) => !own.includes(key)),
    };
    setSaving(true);
    try {
      const preview = await previewHostDefaultsLevel(defaultsTarget, change);
      setSaving(false);
      const ok = await confirm({
        title: t("hostDefaults.confirmTitle"),
        description:
          preview.changedHosts > 0
            ? t("hostDefaults.confirmChanges", { count: preview.changedHosts })
            : t("hostDefaults.confirmNoChanges"),
        confirmLabel: t("hostDefaults.save"),
        destructive: false,
      });
      if (!ok) return false;
      setSaving(true);
      const result = await saveHostDefaultsLevel(defaultsTarget, change);
      setLevelKeys(Object.keys(change.set));
      setDirty(false);
      if (result.jobId) {
        void waitForDefaultsJob(result.jobId).then(() => hostsChanged.notify());
      } else {
        toast.success(
          t("hostDefaults.saved", { count: result.changedHosts ?? 0 }),
        );
        hostsChanged.notify();
      }
      return true;
    } catch {
      toast.error(t("hostDefaults.saveFailed"));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const withOverrides = ({ form }: HostEdit): HostEditorForm => ({
    ...form,
    // The name is optional; the address names the host then.
    name: form.name.trim() || form.ip.trim(),
    defaultOverrides: form.defaultOverrides
      ? withAllNamespaces(form.defaultOverrides, defaultKeys)
      : null,
  });
  const payloadOf = (edit: HostEdit) => {
    const full = buildHostEditorPayload(withOverrides(edit), edit.protocols);
    return lockLogin ? omitOwnerSshAuthFromSharedEdit(full) : full;
  };

  const pluginValuesOf = (edit: HostEdit) =>
    ownPluginValues(
      withProtocolSettings(edit.form.pluginSettings, edit.protocols),
      withOverrides(edit).defaultOverrides,
      defaultKeys,
    );
  /** What a save has to write. A new host has nothing stored yet. */
  const pluginValuesToSave = (edit: HostEdit) => {
    const values = pluginValuesOf(edit);
    return host
      ? changedPluginValues(values, pluginValuesOf(base.current))
      : values;
  };

  /** Names what a save took over from someone else, for its toast. */
  const mergedText = async (parts: string[]) => {
    if (parts.length === 0) return undefined;
    const { hostPartLabel } = await import("./host-part-text");
    return t("editConflict.merged", {
      fields: parts.map((part) => hostPartLabel(t, plugins, part)).join(", "),
    });
  };

  /**
   * Saves the host. Returns the saved host, or null when it failed or the
   * question about someone else's change was cancelled.
   */
  const save = async (): Promise<SSHHost | null> => {
    setSaving(true);
    try {
      await loading.current;
      let saved: SSHHost;
      let edit = latest.current;
      let taken: string[] = [];
      if (host) {
        const result = await saveMerged<HostEdit, SSHHost>({
          shape: hostEditShape,
          base: base.current,
          mine: edit,
          version: version.current,
          send: (value, editVersion) => {
            const data = { ...payloadOf(value), editVersion };
            return adminTargetUserId
              ? adminUpdateUserHost(adminTargetUserId, hostId, data)
              : updateSSHHost(hostId, data);
          },
          read: (current) => ({
            value: hostEditOf(current),
            version: current.editVersion,
          }),
          ask,
        });
        if (!result) return null;
        ({ saved, value: edit, taken } = result);
        if (edit !== latest.current) show(edit);
      } else {
        const data = payloadOf(edit);
        saved = adminTargetUserId
          ? await adminCreateUserHost(adminTargetUserId, data)
          : await createSSHHost(data);
      }
      // A new host has no id to scope plugin values to until it exists, and
      // a plugin refusing a value does not undo the host save.
      const savedPluginValues = await savePluginValues(
        Number(saved.id),
        pluginValuesToSave(edit),
      );
      saved = {
        ...saved,
        pluginSettings: {
          ...(saved.pluginSettings ?? {}),
          ...savedPluginValues,
        },
      };
      setDirty(false);
      base.current = edit;
      version.current = {};
      setSaves((count) => count + 1);
      hostsChanged.notify();
      toast.success(host ? t("hosts.hostUpdated") : t("hosts.hostCreated"), {
        description: await mergedText(taken),
      });
      return saved;
    } catch (err) {
      const reason = (err as { response?: { data?: { error?: unknown } } })
        ?.response?.data?.error;
      toast.error(
        typeof reason === "string" && reason
          ? `${t("hosts.failedToSave")}: ${reason}`
          : t("hosts.failedToSave"),
      );
      return null;
    } finally {
      setSaving(false);
    }
  };

  return {
    form,
    setForm,
    setField,
    updateForm,
    protocols,
    setProtocol,
    template,
    pickTemplate,
    forgetTemplate,
    defaults,
    defaultsMode,
    dirty,
    setDirty,
    saving,
    save,
    saveDefaults,
    conflict,
    errors,
    readOnly,
    lockLogin,
    lock,
    isShared,
    sharedCopy,
  };
}

export type HostFormState = ReturnType<typeof useHostForm>;
