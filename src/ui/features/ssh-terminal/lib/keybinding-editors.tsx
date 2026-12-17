import { useTranslation, type KeybindingActionEditorProps } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";

import { kit } from "@/components/kit-looks";
export function PasteNote() {
  const { t } = useTranslation();
  return (
    <span className="text-small text-fg-dim">
      {t("keybindings.clipboardPermissionNote")}
    </span>
  );
}

export function SendControlCodeEditor({
  action,
  onChange,
}: KeybindingActionEditorProps) {
  const { t } = useTranslation();
  const value =
    typeof action.controlCode === "string" ? action.controlCode : "";
  return (
    <div className="flex flex-col gap-1">
      <label className="text-small font-strong">
        {t("keybindings.controlCodeLabel")}
      </label>
      <Input
        aria-label={t("keybindings.controlCodeLabel")}
        value={value}
        maxLength={1}
        onChange={(e) =>
          onChange({
            type: action.type,
            controlCode: e.target.value.toLowerCase() || undefined,
          })
        }
        placeholder="w"
        className="w-short-field font-mono"
      />
    </div>
  );
}

export function SendTextEditor({
  action,
  onChange,
}: KeybindingActionEditorProps) {
  const { t } = useTranslation();
  const text = typeof action.text === "string" ? action.text : "";
  const appendEnter = action.appendEnter === true;
  return (
    <div className="flex flex-col gap-1">
      <label className="text-small font-strong">
        {t("keybindings.textLabel")}
      </label>
      <textarea
        aria-label={t("keybindings.textLabel")}
        value={text}
        onChange={(e) =>
          onChange({ type: action.type, text: e.target.value, appendEnter })
        }
        className={`w-full h-compact-list px-3 py-2 text-small text-fg placeholder:text-fg-dim resize-none outline-none font-mono ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
      />
      <label className="flex items-center gap-2 text-small text-fg-dim">
        <Checkbox
          checked={appendEnter}
          onCheckedChange={(checked) =>
            onChange({
              type: action.type,
              text,
              appendEnter: checked === true,
            })
          }
        />
        {t("keybindings.appendEnterLabel")}
      </label>
    </div>
  );
}
