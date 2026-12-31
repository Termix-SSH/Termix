import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { kit } from "@/components/kit-looks";

/** A color with a swatch and its code. Empty means the fallback. */
export function ColorField({
  label,
  value,
  fallback,
  onChange,
  clearable = false,
}: {
  label: string;
  value: string | undefined;
  fallback: string;
  onChange: (color: string | undefined) => void;
  clearable?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <label className="text-small font-strong text-fg-dim">{label}</label>
      <div className="flex items-center gap-2">
        <input
          aria-label={label}
          type="color"
          value={value || fallback}
          onChange={(e) => onChange(e.target.value)}
          className={`w-control h-control cursor-pointer rounded-control ${kit.lineBox}`}
        />
        <Input
          aria-label={label}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
          placeholder={fallback}
          className="h-control text-normal flex-1"
        />
        {clearable && value && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            className="text-small text-fg-dim hover:text-fg shrink-0"
          >
            {t("homepage.clearColor")}
          </button>
        )}
      </div>
    </div>
  );
}
