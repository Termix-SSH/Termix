import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Input } from "@/components/input";

/**
 * One short step in the band under a table's action row: what it does, one
 * field, Save and Cancel. Enter saves and Escape cancels.
 */
export function ActionBandForm({
  label,
  value,
  onChange,
  onSave,
  onCancel,
  suggestions,
  placeholder,
  busy = false,
  canSave = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
  /** Values offered while typing, like the folders that exist. */
  suggestions?: string[];
  placeholder?: string;
  busy?: boolean;
  canSave?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const listId = suggestions?.length ? `${id}-list` : undefined;
  const inputRef = useRef<HTMLInputElement>(null);
  // A closing menu hands focus back to its button after this mounts.
  useEffect(() => {
    const focus = () => inputRef.current?.focus({ preventScroll: true });
    focus();
    const timer = setTimeout(focus, 0);
    return () => clearTimeout(timer);
  }, []);
  return (
    <form
      data-slot="action-band-form"
      className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !busy) onSave();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <label htmlFor={id} className="shrink-0 text-normal text-fg">
        {label}
      </label>
      <Input
        ref={inputRef}
        id={id}
        className="w-list"
        list={listId}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {listId && (
        <datalist id={listId}>
          {suggestions!.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      )}
      <Button type="submit" busy={busy} disabled={!canSave}>
        {t("common.save")}
      </Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
        {t("common.cancel")}
      </Button>
    </form>
  );
}
