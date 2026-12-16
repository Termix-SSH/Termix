import { PlayIcon, PlusIcon, TrashIcon, ZapIcon } from "@/components/icons";
import { useTranslation, type HostEditorSectionProps } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import {
  HostDefaultBadge,
  DefaultsOnly as HostDefaultField,
} from "@/lib/host-defaults-context";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { Select2 } from "@/components/select2";
import {
  PLUGIN_ID,
  readStartupSnippetId,
} from "../../../types/snippets/host-settings.js";
import { useSnippetOptions } from "./use-snippet-options";

type PluginSettingsBag = Record<string, Record<string, unknown>>;

/** A quick action row while it is being edited: the snippet may be unset. */
interface QuickActionRow {
  name: string;
  snippetId: number | null;
}

function readRows(value: unknown): QuickActionRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    const row = (entry ?? {}) as { name?: unknown; snippetId?: unknown };
    const id = Number(row.snippetId);
    return {
      name: typeof row.name === "string" ? row.name : "",
      snippetId: Number.isInteger(id) && id > 0 ? id : null,
    };
  });
}

/**
 * The host editor's Snippets tab: the snippet a terminal runs when it
 * connects, and the quick action buttons Host Metrics shows for the host.
 * Both are this plugin's host settings, saved with the host.
 */
export function HostSnippetsSection({
  form,
  updateForm,
  adminTargetUserId,
}: HostEditorSectionProps) {
  const { t } = useTranslation();
  const { options } = useSnippetOptions(adminTargetUserId);
  const own =
    (form.pluginSettings as PluginSettingsBag | undefined)?.[PLUGIN_ID] ?? {};
  const startupSnippetId = readStartupSnippetId(own.startupSnippetId);
  const quickActions = readRows(own.quickActions);

  const write = (values: Record<string, unknown>) =>
    updateForm((current) => {
      const all =
        (current.pluginSettings as PluginSettingsBag | undefined) ?? {};
      return {
        ...current,
        pluginSettings: {
          ...all,
          [PLUGIN_ID]: { ...(all[PLUGIN_ID] ?? {}), ...values },
        },
      };
    });

  const setQuickActions = (rows: QuickActionRow[]) =>
    write({ quickActions: rows });

  return (
    <>
      <HostDefaultField settingKey="startupSnippetId">
        <SectionCard
          title={t("host.startupTitle")}
          icon={<PlayIcon className="size-icon" />}
        >
          <div className="flex flex-col gap-1 py-3">
            <p className="flex items-center gap-1 text-small text-fg-dim">
              {t("host.startupDescription")}
              <HostDefaultBadge settingKey="startupSnippetId" />
            </p>
            <Select2
              aria-label={t("host.startupTitle")}
              value={startupSnippetId ?? ""}
              onChange={(e) =>
                write({
                  startupSnippetId: e.target.value
                    ? Number(e.target.value)
                    : null,
                })
              }
              className="w-full"
            >
              <option value="">{t("host.none")}</option>
              {options.map((snippet) => (
                <option key={snippet.id} value={snippet.id}>
                  {snippet.name}
                </option>
              ))}
            </Select2>
          </div>
        </SectionCard>
      </HostDefaultField>
      <HostDefaultField settingKey="quickActions">
        <SectionCard
          title={t("host.quickActionsTitle")}
          icon={<ZapIcon className="size-icon" />}
          action={
            <Button
              onClick={() =>
                setQuickActions([
                  ...quickActions,
                  { name: "", snippetId: null },
                ])
              }
            >
              <PlusIcon /> {t("host.addQuickAction")}
            </Button>
          }
        >
          <div className="flex flex-col gap-3 py-3">
            <p className="flex items-center gap-1 text-small text-fg-dim">
              {t("host.quickActionsDescription")}
              <HostDefaultBadge settingKey="quickActions" />
            </p>
            {quickActions.length === 0 && (
              <div className="flex flex-col items-center justify-center py-4 text-fg-dim gap-1">
                <ZapIcon />
                <span className="text-small">{t("host.noQuickActions")}</span>
              </div>
            )}
            {quickActions.map((row, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  className="flex-1"
                  placeholder={t("host.buttonLabel")}
                  value={row.name}
                  onChange={(e) => {
                    const next = [...quickActions];
                    next[index] = { ...row, name: e.target.value };
                    setQuickActions(next);
                  }}
                />
                <Select2
                  aria-label={t("host.selectSnippet")}
                  className="flex-1"
                  value={row.snippetId ?? ""}
                  onChange={(e) => {
                    const next = [...quickActions];
                    next[index] = {
                      ...row,
                      snippetId: e.target.value ? Number(e.target.value) : null,
                    };
                    setQuickActions(next);
                  }}
                >
                  <option value="">{t("host.selectSnippet")}</option>
                  {options.map((snippet) => (
                    <option key={snippet.id} value={snippet.id}>
                      {snippet.name}
                    </option>
                  ))}
                </Select2>
                <IconButton
                  label={t("host.removeQuickAction")}
                  onClick={() =>
                    setQuickActions(quickActions.filter((_, i) => i !== index))
                  }
                >
                  <TrashIcon />
                </IconButton>
              </div>
            ))}
          </div>
        </SectionCard>
      </HostDefaultField>
    </>
  );
}
