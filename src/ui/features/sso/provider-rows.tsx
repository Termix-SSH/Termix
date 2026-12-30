import type { ReactNode } from "react";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import type { Fields } from "./provider-fields";
import { RequiredLabel } from "./RequiredLabel";

/** The state of the provider form that its sections draw from. */
export interface FormState {
  fields: Fields;
  set: (key: keyof Fields, value: string) => void;
  required: ReadonlySet<keyof Fields>;
  /** The error under a field, once a save was tried. */
  errorOf: (key: keyof Fields) => string | undefined;
  /** A lookup at the provider is running. */
  reading: boolean;
}

interface RowProps {
  form: FormState;
  name: keyof Fields;
  label: string;
  hint?: string;
}

export function Field({
  form,
  name,
  label,
  hint,
  children,
}: RowProps & { children: ReactNode }) {
  return (
    <FormRow
      label={
        form.required.has(name) ? <RequiredLabel>{label}</RequiredLabel> : label
      }
      hint={hint}
      error={form.errorOf(name)}
    >
      {children}
    </FormRow>
  );
}

export function TextRow({
  placeholder,
  ...row
}: RowProps & { placeholder: string }) {
  const { form, name } = row;
  return (
    <Field {...row}>
      <Input
        value={form.fields[name]}
        onChange={(event) => form.set(name, event.target.value)}
        placeholder={placeholder}
      />
    </Field>
  );
}

export function AreaRow({
  placeholder = "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----",
  rows = 4,
  ...row
}: RowProps & { placeholder?: string; rows?: number }) {
  const { form, name } = row;
  return (
    <Field {...row}>
      <Textarea
        value={form.fields[name]}
        onChange={(event) => form.set(name, event.target.value)}
        placeholder={placeholder}
        rows={rows}
        className="font-mono resize-y"
      />
    </Field>
  );
}

/** On is stored as "1", off as an empty field. */
export function SwitchRow({ form, name, label, hint }: RowProps) {
  return (
    <FormRow label={label} hint={hint}>
      <Switch
        aria-label={label}
        checked={form.fields[name] === "1"}
        onCheckedChange={(on) => form.set(name, on ? "1" : "")}
      />
    </FormRow>
  );
}
