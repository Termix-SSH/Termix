import { useTranslation } from "react-i18next";
import {
  Field,
  SecretField,
  SelectField,
  SwitchRow,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { HostParentPicker } from "@/hosts/HostParentPicker";
import { useShellController } from "@/shell/controller/shell-context";
import type { SourceField } from "@/types/host-sources";

/** One field of the source type's own form. */
export function TypeField({
  field,
  value,
  saved,
  error,
  onChange,
}: {
  field: SourceField;
  value: unknown;
  saved: boolean;
  error?: string;
  onChange: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  const { hosts } = useShellController();
  const shared = {
    label: t(field.labelKey),
    hint: field.hintKey ? t(field.hintKey) : undefined,
    placeholder: field.placeholder,
    error,
    onChange,
  };
  const text = typeof value === "string" ? value : "";
  switch (field.kind) {
    case "switch":
      return (
        <SwitchRow
          label={shared.label}
          description={shared.hint}
          checked={value === true}
          onChange={onChange}
        />
      );
    case "host":
      return (
        <Field label={shared.label} hint={shared.hint} error={error}>
          <HostParentPicker
            value={value ? String(value) : ""}
            onChange={(id) => onChange(id ? Number(id) : null)}
            hosts={hosts.list}
            emptyLabel={t("hostSources.pickHost")}
          />
        </Field>
      );
    case "select":
      return (
        <SelectField
          {...shared}
          value={text}
          options={(field.options ?? []).map((option) => ({
            value: option.value,
            label: t(option.labelKey),
          }))}
        />
      );
    case "textarea":
      return <TextAreaField {...shared} value={text} mono />;
    case "secret": {
      const hint = saved ? t("hostSources.secretSaved") : shared.hint;
      return field.multiline ? (
        <TextAreaField {...shared} hint={hint} value={text} mono />
      ) : (
        <SecretField {...shared} hint={hint} value={text} />
      );
    }
    default:
      return <TextField {...shared} value={text} />;
  }
}
