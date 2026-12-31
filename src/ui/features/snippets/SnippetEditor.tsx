import { lazy, Suspense, useState } from "react";
import { useTranslation } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { Select } from "@/components/select";
import { Textarea } from "@/components/textarea";
import { HostPicker } from "./HostPicker";
import type { AskConflict } from "@/edit-conflict/save";
import { useConflict } from "@/edit-conflict/use-conflict";
import {
  SNIPPET_LABELS,
  snippetFormValues,
  type SnippetFormValues,
} from "./snippet-form";
import type { Snippet } from "./types";
import { extractSecretNames } from "../../../types/snippets/variables.js";

const EditConflictView = lazy(() =>
  import("@/edit-conflict/EditConflictView").then((module) => ({
    default: module.EditConflictView<SnippetFormValues>,
  })),
);

const NO_FOLDER = "__none__";

/** A field as text, for the question about someone else's change. */
function valueText(
  value: SnippetFormValues,
  part: string,
  t: (key: string) => string,
): string | null {
  if (part === "isNote") return t(value.isNote ? "typeNote" : "typeCommand");
  // Hosts only by their number would say nothing.
  if (part === "hostIds") return value.hostIds.length > 0 ? null : "";
  return value[part as "name" | "content" | "description" | "folder"];
}

/** The command or note itself. Ctrl+Enter saves. */
function ContentField({
  content,
  isNote,
  error,
  onChange,
  onSave,
}: {
  content: string;
  isNote: boolean;
  error: string | null;
  onChange: (content: string) => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const secretNames = extractSecretNames(content);
  return (
    <FormRow
      label={t(isNote ? "noteLabel" : "commandLabel")}
      htmlFor="snippet-content"
      error={error}
      hint={
        secretNames.length > 0
          ? `${t("secrets.usesSecrets")}: ${secretNames.join(", ")}`
          : t("variablesHint", { secret: "{{NAME}}" })
      }
    >
      <Textarea
        id="snippet-content"
        value={content}
        placeholder={t(isNote ? "notePlaceholder" : "commandPlaceholder")}
        aria-invalid={!!error || undefined}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSave();
          }
        }}
        rows={8}
        className="resize-y font-mono"
      />
    </FormRow>
  );
}

/**
 * Add or edit one snippet, in the place it was opened from: the detail side
 * of the Snippets page, or the side list beside a terminal.
 */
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
  onSave: (
    values: SnippetFormValues,
    ask: AskConflict<SnippetFormValues>,
  ) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [initial] = useState(() => snippetFormValues(snippet, defaultFolder));
  const { ask, question } = useConflict<SnippetFormValues>();
  const [values, setValues] = useState<SnippetFormValues>(initial);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);

  const set = <K extends keyof SnippetFormValues>(
    key: K,
    value: SnippetFormValues[K],
  ) => setValues((prev) => ({ ...prev, [key]: value }));

  const nameError = !values.name.trim() ? t("nameRequired") : null;
  const contentError = !values.content.trim() ? t("contentRequired") : null;
  const errorCount = (nameError ? 1 : 0) + (contentError ? 1 : 0);
  // A snippet can point at a folder that has no metadata row yet.
  const folderNames = Array.from(
    new Set([...knownFolders, ...(values.folder ? [values.folder] : [])]),
  ).sort((a, b) => a.localeCompare(b));

  async function handleSave() {
    setTried(true);
    if (errorCount > 0 || saving) return;
    setSaving(true);
    try {
      await onSave(values, ask);
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormPage
      title={t(snippet ? "editSnippetTitle" : "createSnippetTitle")}
      subPage
      onCancel={onBack}
      actions={
        <Button
          variant="primary"
          busy={saving}
          disabled={saving || (!!snippet && !dirty)}
          onClick={() => void handleSave()}
        >
          {t(snippet ? "saveSnippetButton" : "createSnippetButton")}
        </Button>
      }
      status={
        tried && errorCount > 0 ? (
          <ErrorLine>{t("fixErrors", { count: errorCount })}</ErrorLine>
        ) : undefined
      }
      end={
        <Button variant="ghost" disabled={saving} onClick={onBack}>
          {t("cancel")}
        </Button>
      }
    >
      <SectionColumns
        side={
          values.isNote ? undefined : (
            <SectionCard title={t("targetHostsLabel")}>
              <p className="text-small text-fg-dim">{t("targetHostsHint")}</p>
              <HostPicker
                label={t("targetHostsLabel")}
                value={values.hostIds}
                onChange={(ids) => set("hostIds", ids)}
              />
            </SectionCard>
          )
        }
      >
        <SectionCard title={t("snippetSection")}>
          <FormRow
            label={t("nameLabel")}
            htmlFor="snippet-name"
            error={tried ? nameError : null}
          >
            <Input
              id="snippet-name"
              autoFocus
              value={values.name}
              placeholder={t("namePlaceholder")}
              aria-invalid={(tried && !!nameError) || undefined}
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
            <Select
              aria-label={t("folderLabel")}
              value={values.folder || NO_FOLDER}
              onValueChange={(next) =>
                set("folder", next === NO_FOLDER ? "" : next)
              }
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
            <ButtonGroup
              label={t("typeLabel")}
              value={values.isNote ? "note" : "command"}
              onChange={(next) => set("isNote", next === "note")}
              items={[
                { value: "command", label: t("typeCommand") },
                { value: "note", label: t("typeNote") },
              ]}
            />
          </FormRow>
          <ContentField
            content={values.content}
            isNote={values.isNote}
            error={tried ? contentError : null}
            onChange={(content) => set("content", content)}
            onSave={() => void handleSave()}
          />
        </SectionCard>
      </SectionColumns>
      {question && (
        <Suspense fallback={null}>
          <EditConflictView
            question={question}
            label={(part) => t(SNIPPET_LABELS[part])}
            text={(value, part) => valueText(value, part, t)}
            mono={["content"]}
          />
        </Suspense>
      )}
    </FormPage>
  );
}
