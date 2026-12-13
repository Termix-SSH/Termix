import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { SettingRow, FakeSwitch } from "@/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/select";
import { cn } from "@/lib/utils";

/** Label + control + optional hint, the shape every field shares. */
export function Field({
  label,
  hint,
  error,
  aside,
  htmlFor,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  aside?: ReactNode;
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div data-setting-row="" className={cn("flex flex-col gap-1.5", className)}>
      {(label || aside) && (
        <div className="flex items-center gap-2">
          <label
            htmlFor={htmlFor}
            className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground"
          >
            {label}
          </label>
          {aside && <span className="ml-auto">{aside}</span>}
        </div>
      )}
      {children}
      {error ? (
        <span className="text-[10px] text-destructive">{error}</span>
      ) : hint ? (
        <span className="text-[10px] text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  aside,
  disabled,
  mono,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: ReactNode;
  error?: string;
  aside?: ReactNode;
  disabled?: boolean;
  mono?: boolean;
  className?: string;
}) {
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      aside={aside}
      className={className}
    >
      <Input
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={!!error}
        className={mono ? "font-mono" : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  min,
  max,
  disabled,
  className,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  placeholder?: string;
  hint?: ReactNode;
  error?: string;
  min?: number;
  max?: number;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      <Input
        type="number"
        value={Number.isFinite(value) ? value : ""}
        placeholder={placeholder}
        min={min}
        max={max}
        disabled={disabled}
        aria-invalid={!!error}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </Field>
  );
}

/** Values the server sends in place of a stored secret. */
const SECRET_SENTINELS = [
  "existing_password",
  "existing_key",
  "existing_key_password",
  "existing_sudo_password",
  "existing_rdp_password",
  "existing_vnc_password",
  "existing_telnet_password",
];

function isSecretSentinel(value: string): boolean {
  return SECRET_SENTINELS.includes(value);
}

export function SecretField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: ReactNode;
  error?: string;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const saved = isSecretSentinel(value);
  return (
    <Field
      label={label}
      hint={saved ? t("fields.secretSaved") : hint}
      error={error}
      className={className}
    >
      <PasswordInput
        value={saved ? "" : value}
        placeholder={saved ? "••••••••" : placeholder}
        disabled={disabled}
        aria-invalid={!!error}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/** A Radix dropdown, so its list uses the theme tokens. */
export function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  hint,
  error,
  disabled,
  className,
  placeholder,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  hint?: ReactNode;
  error?: string;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}) {
  // Radix treats "" as no selection, so empty options get a stand-in value.
  const EMPTY = "__empty__";
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      <Select
        value={value === ("" as T) ? EMPTY : value}
        disabled={disabled}
        onValueChange={(next) => onChange((next === EMPTY ? "" : next) as T)}
      >
        <SelectTrigger aria-invalid={!!error} className="h-8 w-full text-xs">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value === "" ? EMPTY : option.value}
              className="text-xs"
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  placeholder,
  rows = 3,
  hint,
  error,
  aside,
  mono,
  disabled,
  fill,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  hint?: ReactNode;
  error?: string;
  aside?: ReactNode;
  mono?: boolean;
  disabled?: boolean;
  /** Takes the rest of the height, for config and log editors. */
  fill?: boolean;
  className?: string;
}) {
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      aside={aside}
      className={cn(fill && "min-h-0 flex-1", className)}
    >
      <textarea
        rows={rows}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "w-full resize-none border border-border bg-(--field) px-3 py-2 text-xs text-foreground transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
          mono && "font-mono text-[10px]",
          fill && "min-h-40 flex-1",
        )}
      />
    </Field>
  );
}

/** A labelled switch. */
export function SwitchRow({
  label,
  description,
  badge,
  checked,
  onChange,
  disabled,
  defaultKey,
  rowId,
}: {
  label: string;
  description?: ReactNode;
  badge?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  defaultKey?: string;
  rowId?: string;
}) {
  return (
    <SettingRow
      label={label}
      description={description}
      badge={badge}
      defaultKey={defaultKey}
      rowId={rowId}
    >
      <FakeSwitch checked={checked} onChange={onChange} disabled={disabled} />
    </SettingRow>
  );
}
