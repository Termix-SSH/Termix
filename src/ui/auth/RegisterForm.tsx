import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { UsernameRow } from "./login-fields";
import { usePasswordRules } from "./password-rules";

/** Makes an account: the first admin, a sign up or an invite. */
export function RegisterForm({
  username,
  onUsername,
  busy,
  submitLabel,
  onSubmit,
}: {
  username: string;
  onUsername: (value: string) => void;
  busy: boolean;
  submitLabel: string;
  onSubmit: (password: string) => void;
}) {
  const { t } = useTranslation();
  const { minLength } = usePasswordRules();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [tried, setTried] = useState(false);
  const short = password.length < minLength;
  const mismatch = confirm !== password;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!username.trim() || short || mismatch) return;
    onSubmit(password);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <UsernameRow
        id="register-user"
        value={username}
        onChange={onUsername}
        disabled={busy}
        autoFocus
        error={tried && !username.trim() ? t("errors.requiredField") : null}
      />
      <FormRow
        label={t("common.password")}
        htmlFor="register-pass"
        hint={t("auth.minChars", { min: minLength })}
        error={
          tried && short ? t("errors.minLength", { min: minLength }) : null
        }
      >
        <PasswordInput
          id="register-pass"
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
          aria-invalid={tried && short}
          required
        />
      </FormRow>
      <FormRow
        label={t("common.confirmPassword")}
        htmlFor="register-confirm"
        error={
          tried && !short && mismatch ? t("errors.passwordMismatch") : null
        }
      >
        <PasswordInput
          id="register-confirm"
          name="confirm-password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          disabled={busy}
          aria-invalid={tried && !short && mismatch}
          required
        />
      </FormRow>
      <Button type="submit" variant="primary" busy={busy} className="w-full">
        {submitLabel}
      </Button>
    </form>
  );
}
