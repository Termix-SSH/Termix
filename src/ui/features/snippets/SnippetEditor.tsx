import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { FormFooter } from "@/components/list-kit";
import { ToolbarSelect } from "@/components/panel-layout";
import { InlineView } from "@/components/surface/surface-scope";
import { Textarea } from "@/components/textarea";
import { HostChecklist } from "./HostChecklist";
import { parseHostFilter, type Snippet } from "./types";
import { extractSecretNames } from "../../../types/snippets/variables.js";

export interface SnippetFormValues {
  name: string;
  content: string;
  description: string;
  folder: string;
  isNote: boolean;
  hostIds: number[];
}

const NO_FOLDER = "__none__";

/** Add or edit one snippet, in place of the list it was opened from. */
export function SnippetEditor({
  snippet,
  defaultFolder,
  folderNames: knownFolders,
  onBack,
  onSave,
}: {
  /** The snippet being edited, or null to create one. */
  snippet: Snippet | null;
  defaultFolder?: string;
  /** Every folder name, including ones only set on snippets. */
  folderNames: string[];
  onBack: () => void;
  onSave: (values: SnippetFormValues) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [initial] = useState<SnippetFormValues>(() => ({
    name: snippet?.name ?? "",
    content: snippet?.content ?? "",
    description: snippet?.description ?? "",
    folder: snippet?.folder ?? defaultFolder ?? "",
    isNote: snippet?.isNote ?? false,
    hostIds: parseHostFilter(snippet?.hostFilter),
  }));
  const [values, setValues] = useState<SnippetFormValues>(initial);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof SnippetFormValues>(
    key: K,
    value: SnippetFormValues[K],
  ) => setValues((prev) => ({ ...prev, [key]: value }));

  const canSave = !!values.name.trim() && !!values.content.trim() && !saving;
  // A snippet can point at a folder that has no metadata row yet.
  const folderNames = Array.from(
    new Set([...knownFolders, ...(values.folder ? [values.folder] : [])]),
  ).sort((a, b) => a.localeCompare(b));
  const secretNames = extractSecretNames(values.content);

  async function handleSave() {
    if (!canSave) return;
    setSaving(true);
    try {
      await onSave(values);
    } finally {
      setSaving(false);
    }
  }

  return (
    <InlineView
      stacked
      open
      onOpenChange={(open) => !open && onBack()}
      title={t(snippet ? "editSnippetTitle" : "createSnippetTitle")}
      status={snippet?.name}
      footer={
        <FormFooter
          dirty={dirty}
          saving={saving}
          disabled={!canSave}
          onCancel={onBack}
          onSave={() => void handleSave()}
          saveLabel={t(snippet ? "saveSnippetButton" : "createSnippetButton")}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <FormRow label={t("nameLabel")} htmlFor="snippet-name">
          <Input
            id="snippet-name"
            autoFocus
            value={values.name}
            placeholder={t("namePlaceholder")}
            onChange={(e) => set("name", e.target.value)}
          />
        </FormRow>
        <FormRow label={t("descriptionLabel")} htmlFor="snippet-description">
          <Input
            id="snippet-description"
            value={values.description}
            placeholder={t("descriptionPlaceholder")}
            onChange={(e) => set("description", e.target.value)}
          />
        </FormRow>
        <FormRow label={t("folderLabel")}>
          <ToolbarSelect
            label={t("folderLabel")}
            value={values.folder || NO_FOLDER}
            onChange={(next) => set("folder", next === NO_FOLDER ? "" : next)}
            options={[
              { value: NO_FOLDER, label: t("noFolder") },
              ...folderNames.map((name) => ({ value: name, label: name })),
            ]}
          />
        </FormRow>
        <FormRow
          label={t("typeLabel")}
          hint={t(values.isNote ? "typeNoteHint" : "typeCommandHint")}
        >
          <ToolbarSelect
            label={t("typeLabel")}
            value={values.isNote ? "note" : "command"}
            onChange={(next) => set("isNote", next === "note")}
            options={[
              { value: "command", label: t("typeCommand") },
              { value: "note", label: t("typeNote") },
            ]}
          />
        </FormRow>
        <FormRow
          label={t(values.isNote ? "noteLabel" : "commandLabel")}
          htmlFor="snippet-content"
          hint={
            secretNames.length > 0
              ? `${t("secrets.usesSecrets")}: ${secretNames.join(", ")}`
              : t("variablesHint", { secret: "{{NAME}}" })
          }
        >
          <Textarea
            id="snippet-content"
            value={values.content}
            placeholder={t(
              values.isNote ? "notePlaceholder" : "commandPlaceholder",
            )}
            onChange={(e) => set("content", e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void handleSave();
              }
            }}
            rows={8}
            className="resize-y font-mono"
          />
        </FormRow>
        {!values.isNote && (
          <FormRow label={t("targetHostsLabel")} hint={t("targetHostsHint")}>
            <HostChecklist
              label={t("targetHostsLabel")}
              value={values.hostIds}
              onChange={(ids) => set("hostIds", ids)}
            />
            {values.hostIds.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() => set("hostIds", [])}
              >
                {t("clearTargetHosts")}
              </Button>
            )}
          </FormRow>
        )}
      </div>
    </InlineView>
  );
}
