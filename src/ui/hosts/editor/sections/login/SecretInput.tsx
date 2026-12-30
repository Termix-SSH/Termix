import { PasswordInput } from "@/components/password-input";

/** A saved secret shows as an empty box that says it is saved. */
export function SecretInput({
  id,
  value,
  saved,
  savedLabel,
  placeholder,
  onChange,
}: {
  id?: string;
  value: string;
  saved: string;
  savedLabel: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <PasswordInput
      id={id}
      placeholder={value === saved ? savedLabel : placeholder}
      value={value === saved ? "" : value}
      onChange={(event) => onChange(event.target.value)}
      onGenerate={onChange}
    />
  );
}
