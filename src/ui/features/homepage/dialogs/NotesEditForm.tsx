import { useTranslation } from "@/app-api";
import { Textarea } from "@/components/textarea";
import type { NotesConfig, WidgetEditFormProps } from "../types.js";

export function NotesEditForm({
  config,
  onChange,
}: WidgetEditFormProps<NotesConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.content")}
        </label>
        <Textarea
          aria-label={t("homepage.content")}
          value={config.content}
          onChange={(e) => onChange({ ...config, content: e.target.value })}
          placeholder={t("homepage.notesPlaceholder")}
          className="text-normal min-h-compact-list resize-none"
        />
      </div>
    </div>
  );
}
