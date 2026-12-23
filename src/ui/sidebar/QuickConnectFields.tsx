import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { FormRow } from "@/components/form-row";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { useTranslation } from "@/app-api";
import type { QuickConnectField } from "@/sidebar/host-protocols";

/** The values a protocol's fields start with. */
export function fieldDefaults(
  fields: QuickConnectField[] | undefined,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields ?? []) {
    if (field.defaultValue !== undefined)
      values[field.key] = field.defaultValue;
  }
  return values;
}

/** The extra rows a protocol asks for in Quick Connect, like an SMB share. */
export function QuickConnectFields({
  fields,
  values,
  onChange,
  onEnter,
}: {
  fields: QuickConnectField[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onEnter: (event: React.KeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {fields.map((field) => {
        const value = values[field.key] ?? "";
        const hint = field.hintKey ? t(field.hintKey) : undefined;
        if (field.kind === "switch")
          return (
            <FormRow key={field.key} label={t(field.labelKey)} hint={hint}>
              <Switch
                checked={value === "true"}
                onCheckedChange={(on) =>
                  onChange(field.key, on ? "true" : "false")
                }
              />
            </FormRow>
          );
        if (field.kind === "select")
          return (
            <FormRow key={field.key} label={t(field.labelKey)} hint={hint}>
              <Select
                value={value}
                onValueChange={(next) => onChange(field.key, next)}
                options={(field.options ?? []).map((option) => ({
                  value: option.value,
                  label: t(option.labelKey),
                }))}
              />
            </FormRow>
          );
        const TextInput = field.kind === "password" ? PasswordInput : Input;
        return (
          <FormRow key={field.key} label={t(field.labelKey)} hint={hint}>
            <TextInput
              value={value}
              required={field.required}
              onChange={(event) => onChange(field.key, event.target.value)}
              onKeyDown={onEnter}
            />
          </FormRow>
        );
      })}
    </>
  );
}
