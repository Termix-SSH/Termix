import { useId } from "react";
import { useTranslation } from "react-i18next";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import type { useFreshCheck } from "./use-fresh-check";

/** The person's own password, shown once the server asks for it. */
export function FreshCheckRow({
  check,
}: {
  check: ReturnType<typeof useFreshCheck>;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (!check.asked) return null;
  return (
    <FormRow
      label={t("loginChange.yourPassword")}
      htmlFor={id}
      hint={t("loginChange.yourPasswordHint")}
      error={
        check.asked === "WRONG_PASSWORD" || !check.password
          ? t(`loginChange.error.${check.asked}`)
          : undefined
      }
    >
      <PasswordInput
        id={id}
        autoFocus
        autoComplete="current-password"
        value={check.password}
        onChange={(event) => check.setPassword(event.target.value)}
      />
    </FormRow>
  );
}
