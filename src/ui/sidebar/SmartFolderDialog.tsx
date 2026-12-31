import { useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { saveSmartFolder } from "@/api/smart-folders-api";
import { Badge } from "@/components/badge";
import { AddButton, Button, IconButton } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { FormRow } from "@/components/form-row";
import { FormStackContext } from "@/components/form-stack-context";
import { FilterIcon, XIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { smartFoldersChanged } from "@/lib/change-events";
import { pluginName } from "@/lib/plugin-i18n";
import { usePluginHostSections } from "@/settings/use-plugin-host-sections";
import {
  checkSmartRules,
  MAX_SMART_DAYS,
  MAX_SMART_FOLDER_NAME,
  MAX_SMART_RULES,
  type SmartFolder,
  type SmartRule,
  type SmartRuleField,
} from "@/types/smart-folders";
import { useHostProtocols } from "@/registry/host-protocols";
import { OS_NAMES } from "./smart-folders";
import {
  blankDraft,
  fromDraft,
  toDraft,
  type RuleDraft,
} from "./smart-folder-drafts";

const FIELDS: SmartRuleField[] = [
  "tag",
  "status",
  "os",
  "protocol",
  "auth",
  "feature",
  "text",
  "customField",
  "lastUsed",
];

type Option = { value: string; label: string };

interface DialogHost {
  tags?: string[];
  customFields?: { name: string }[];
}

export function SmartFolderDialog({
  folder,
  rules,
  hosts,
  onClose,
}: {
  /** Null when making a new one. */
  folder: SmartFolder | null;
  /** Rules to start a new one from, such as the filters that are on. */
  rules?: SmartRule[];
  hosts: DialogHost[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const auth = useSshAuthProviders();
  const protocols = useHostProtocols();
  const features = usePluginHostSections().filter(
    (plugin) => !!plugin.contributes?.settings?.host?.enableKey,
  );
  const [name, setName] = useState(folder?.name ?? "");
  const [match, setMatch] = useState(folder?.rules.match ?? "all");
  const [drafts, setDrafts] = useState<RuleDraft[]>(() => {
    const start = folder?.rules.rules ?? rules ?? [];
    return start.length > 0 ? start.map(toDraft) : [blankDraft("tag")];
  });
  const [saving, setSaving] = useState(false);

  const checked = checkSmartRules({ match, rules: drafts.map(fromDraft) });
  const ready = !!name.trim() && !!checked;

  const fieldNames = [
    ...new Set(
      hosts.flatMap((host) => (host.customFields ?? []).map((f) => f.name)),
    ),
  ].sort((a, b) => a.localeCompare(b));

  const optionsFor = (field: SmartRuleField): Option[] => {
    switch (field) {
      case "tag":
        return [...new Set(hosts.flatMap((host) => host.tags ?? []))]
          .sort((a, b) => a.localeCompare(b))
          .map((tag) => ({ value: tag, label: tag }));
      case "status":
        return [
          { value: "online", label: t("hosts.filterOnline") },
          { value: "offline", label: t("hosts.filterOffline") },
          { value: "pinned", label: t("hosts.filterPinned") },
        ];
      case "os":
        return Object.entries(OS_NAMES)
          .map(([value, label]) => ({ value, label }))
          .sort((a, b) => a.label.localeCompare(b.label));
      case "protocol":
        return [
          { value: "ssh", label: t("hosts.filterProtocolSsh") },
          ...protocols.map((protocol) => ({
            value: protocol.id,
            label: t(protocol.titleKey),
          })),
        ];
      case "auth":
        return auth.providers.map((option) => ({
          value: option.type,
          label: option.editorTitleKey
            ? t(option.editorTitleKey)
            : t(option.labelKey, { defaultValue: option.type }),
        }));
      case "feature":
        return features.map((plugin) => ({
          value: plugin.id,
          label: pluginName(t, plugin),
        }));
      default:
        return [];
    }
  };

  const change = (index: number, next: Partial<RuleDraft>) =>
    setDrafts((all) =>
      all.map((draft, at) => (at === index ? { ...draft, ...next } : draft)),
    );

  async function save() {
    if (!ready || !checked || saving) return;
    setSaving(true);
    try {
      await saveSmartFolder(folder?.id ?? null, {
        name: name.trim(),
        rules: checked,
      });
      smartFoldersChanged.notify();
      toast.success(t("smartFolderForm.saved"));
      onClose();
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response
        ?.status;
      toast.error(
        status === 409
          ? t("smartFolderForm.tooMany")
          : t("smartFolderForm.saveFailed"),
      );
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FilterIcon className="size-icon shrink-0 text-accent" />
            {folder ? t("smartFolders.edit") : t("smartFolders.new")}
          </DialogTitle>
          <DialogDescription>
            {t("smartFolderForm.description")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <FormStackContext.Provider value>
            <FormRow label={t("smartFolderForm.name")}>
              <Input
                autoFocus
                value={name}
                maxLength={MAX_SMART_FOLDER_NAME}
                onChange={(event) => setName(event.target.value)}
              />
            </FormRow>
            <FormRow label={t("smartFolderForm.match")}>
              <Select
                className="w-full"
                value={match}
                onChange={(event) =>
                  setMatch(event.target.value === "any" ? "any" : "all")
                }
              >
                <option value="all">{t("smartFolderForm.matchAll")}</option>
                <option value="any">{t("smartFolderForm.matchAny")}</option>
              </Select>
            </FormRow>
          </FormStackContext.Provider>
          <div className="flex flex-col gap-3">
            {drafts.map((draft, index) => (
              <RuleRow
                key={index}
                draft={draft}
                options={optionsFor(draft.field)}
                fieldNames={fieldNames}
                onChange={(next) => change(index, next)}
                onField={(field) =>
                  setDrafts((all) =>
                    all.map((entry, at) =>
                      at === index ? blankDraft(field) : entry,
                    ),
                  )
                }
                onRemove={
                  drafts.length > 1
                    ? () =>
                        setDrafts((all) => all.filter((_, at) => at !== index))
                    : undefined
                }
              />
            ))}
          </div>
          {drafts.length < MAX_SMART_RULES && (
            <AddButton
              type="button"
              className="self-start"
              label={t("smartFolderForm.addRule")}
              onClick={() => setDrafts((all) => [...all, blankDraft("status")])}
            />
          )}
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={!ready || saving}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RuleRow({
  draft,
  options,
  fieldNames,
  onChange,
  onField,
  onRemove,
}: {
  draft: RuleDraft;
  options: Option[];
  fieldNames: string[];
  onChange: (next: Partial<RuleDraft>) => void;
  onField: (field: SmartRuleField) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const labelOf = (value: string) =>
    options.find((option) => option.value === value)?.label ?? value;
  const rest = options.filter((option) => !draft.values.includes(option.value));
  return (
    <div className="flex items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row">
        <Select
          className="w-full sm:w-form-label"
          aria-label={t("smartFolderForm.field")}
          value={draft.field}
          onChange={(event) => onField(event.target.value as SmartRuleField)}
        >
          {FIELDS.map((field) => (
            <option key={field} value={field}>
              {t(`smartFolderForm.fields.${field}`)}
            </option>
          ))}
        </Select>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {draft.field === "text" ? (
            <Input
              aria-label={t("smartFolderForm.fields.text")}
              placeholder={t("smartFolderForm.textPlaceholder")}
              value={draft.text}
              onChange={(event) => onChange({ text: event.target.value })}
            />
          ) : draft.field === "customField" ? (
            <>
              <Input
                aria-label={t("smartFolderForm.fieldName")}
                placeholder={t("smartFolderForm.fieldName")}
                value={draft.name}
                list="smart-field-names"
                onChange={(event) => onChange({ name: event.target.value })}
              />
              <datalist id="smart-field-names">
                {fieldNames.map((entry) => (
                  <option key={entry} value={entry} />
                ))}
              </datalist>
              <Input
                aria-label={t("smartFolderForm.fieldValue")}
                placeholder={t("smartFolderForm.anyValue")}
                value={draft.text}
                onChange={(event) => onChange({ text: event.target.value })}
              />
            </>
          ) : draft.field === "lastUsed" ? (
            <div className="flex items-center gap-1">
              <Select
                className="min-w-0 flex-1"
                aria-label={t("smartFolderForm.fields.lastUsed")}
                value={draft.older ? "older" : "within"}
                onChange={(event) =>
                  onChange({ older: event.target.value === "older" })
                }
              >
                <option value="within">
                  {t("smartFolderForm.usedWithin")}
                </option>
                <option value="older">
                  {t("smartFolderForm.notUsedWithin")}
                </option>
              </Select>
              <Input
                type="number"
                min={1}
                max={MAX_SMART_DAYS}
                className="w-short-field"
                aria-label={t("smartFolderForm.days")}
                value={draft.days}
                onChange={(event) => onChange({ days: event.target.value })}
              />
              <span className="text-small text-fg-dim">
                {t("smartFolderForm.days")}
              </span>
            </div>
          ) : (
            <>
              {draft.values.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {draft.values.map((value) => (
                    <Badge key={value} variant="default" className="pe-0">
                      {labelOf(value)}
                      <button
                        type="button"
                        aria-label={t("smartFolderForm.removeValue", {
                          value: labelOf(value),
                        })}
                        title={t("common.remove")}
                        className="flex size-icon items-center justify-center rounded-pill text-fg-dim hover:text-fg"
                        onClick={() =>
                          onChange({
                            values: draft.values.filter((v) => v !== value),
                          })
                        }
                      >
                        <XIcon />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
              <Select
                className="w-full"
                aria-label={t("smartFolderForm.addValue")}
                value=""
                disabled={rest.length === 0}
                onChange={(event) =>
                  event.target.value &&
                  onChange({ values: [...draft.values, event.target.value] })
                }
              >
                <option value="">{t("smartFolderForm.addValue")}</option>
                {rest.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </>
          )}
        </div>
      </div>
      {onRemove && (
        <IconButton
          type="button"
          label={t("smartFolderForm.removeRule")}
          onClick={onRemove}
        >
          <XIcon />
        </IconButton>
      )}
    </div>
  );
}
