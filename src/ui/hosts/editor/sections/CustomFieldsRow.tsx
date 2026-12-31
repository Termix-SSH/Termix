import { useTranslation } from "react-i18next";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import {
  MAX_CUSTOM_FIELDS,
  MAX_FIELD_NAME,
  MAX_FIELD_VALUE,
} from "@/types/custom-fields";
import type { HostFormState } from "../use-host-form";
import { RowList } from "../fields";

/** Name and value pairs of the host's own, such as rack or owner. */
export function CustomFieldsRow({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const { form, setField, errors } = state;
  return (
    <FormRow
      label={t("hostEditor.customFields")}
      hint={t("hostEditor.customFieldsHint", {
        example: "{{host.field.name}}",
      })}
      error={errors.customFields ? t(errors.customFields) : undefined}
    >
      <RowList
        items={form.customFields}
        onChange={(items) => setField("customFields", items)}
        make={() => ({ name: "", value: "" })}
        addLabel={t("hostEditor.addCustomField")}
        max={MAX_CUSTOM_FIELDS}
      >
        {(field, update) => (
          <>
            <div className="min-w-0 flex-1">
              <Input
                aria-label={t("hostEditor.customFieldName")}
                placeholder={t("hostEditor.customFieldName")}
                maxLength={MAX_FIELD_NAME}
                value={field.name}
                onChange={(event) => update({ name: event.target.value })}
              />
            </div>
            <div className="min-w-0 flex-1">
              <Input
                aria-label={t("hostEditor.customFieldValue")}
                placeholder={t("hostEditor.customFieldValue")}
                maxLength={MAX_FIELD_VALUE}
                value={field.value}
                onChange={(event) => update({ value: event.target.value })}
              />
            </div>
          </>
        )}
      </RowList>
    </FormRow>
  );
}
