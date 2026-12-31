import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/checkbox";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";

/** The user name field, with what password managers look for. */
export function UsernameRow({
  id,
  value,
  onChange,
  disabled,
  autoComplete = "username",
  autoFocus,
  error,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoComplete?: string;
  autoFocus?: boolean;
  error?: string | null;
}) {
  const { t } = useTranslation();
  return (
    <FormRow label={t("common.username")} htmlFor={id} error={error}>
      <Input
        id={id}
        name="username"
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-invalid={!!error}
        required
      />
    </FormRow>
  );
}

/** Remember me, when the server allows it. */
export function RememberRow({
  id,
  checked,
  onChange,
  disabled,
  extra,
}: {
  id: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-2">
      <label
        htmlFor={id}
        className="flex items-center gap-2 text-normal text-fg"
      >
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(value) => onChange(value === true)}
          disabled={disabled}
        />
        {t("auth.rememberMe")}
      </label>
      {extra}
    </div>
  );
}
