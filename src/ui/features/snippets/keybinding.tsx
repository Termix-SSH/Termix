import { Select } from "@/components/select";
import { useTranslation, type KeybindingActionEditorProps } from "@/app-api";
import { useSnippetOptions } from "./use-snippet-options";
import {
  RUN_SNIPPET_ACTION,
  snippetIdOf,
} from "@/features/snippets/run-snippet-binding";

/** Picks the snippet a "Run snippet" binding runs. */
export function RunSnippetEditor({
  action,
  onChange,
}: KeybindingActionEditorProps) {
  const { t } = useTranslation();
  const { options } = useSnippetOptions();
  return (
    <div className="flex flex-col gap-1">
      <label className="text-small text-fg-dim">
        {t("keybindings.snippetLabel")}
      </label>
      <Select
        aria-label={t("keybindings.snippetLabel")}
        value={snippetIdOf(action)}
        onChange={(e) =>
          onChange({
            type: RUN_SNIPPET_ACTION,
            snippetId: e.target.value || undefined,
            appendEnter: true,
          })
        }
      >
        <option value="">{t("keybindings.selectSnippet")}</option>
        {options.map((snippet) => (
          <option key={snippet.id} value={String(snippet.id)}>
            {snippet.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** The bound snippet's name in the binding list, or a warning once it is gone. */
export function RunSnippetSummary({ action }: KeybindingActionEditorProps) {
  const { t } = useTranslation();
  const { options, loaded } = useSnippetOptions();
  if (!loaded) return null;
  const snippet = options.find((s) => String(s.id) === snippetIdOf(action));
  if (snippet) return <span>({snippet.name})</span>;
  return (
    <span className="text-error">({t("keybindings.snippetMissing")})</span>
  );
}
