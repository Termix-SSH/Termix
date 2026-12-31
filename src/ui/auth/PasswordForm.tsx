import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { RememberRow, UsernameRow } from "./login-fields";

/** User name and password, the usual way in. */
export function PasswordForm({
  username,
  onUsername,
  remember,
  busy,
  onForgot,
  onSubmit,
  children,
}: {
  username: string;
  onUsername: (value: string) => void;
  /** Null when the server turned remember me off. */
  remember: { checked: boolean; onChange: (value: boolean) => void } | null;
  busy: boolean;
  /** Null when password reset is off. */
  onForgot: (() => void) | null;
  onSubmit: (password: string) => void;
  /** Login methods drawn under the form, like a passkey button. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(password);
  };
  const forgot = onForgot && (
    <Button type="button" variant="link" onClick={onForgot}>
      {t("auth.forgotPassword")}
    </Button>
  );
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <UsernameRow
        id="login-user"
        value={username}
        onChange={onUsername}
        disabled={busy}
        autoFocus
      />
      <FormRow label={t("common.password")} htmlFor="login-pass">
        <PasswordInput
          id="login-pass"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
          required
        />
      </FormRow>
      {remember ? (
        <RememberRow
          id="login-remember"
          checked={remember.checked}
          onChange={remember.onChange}
          disabled={busy}
          extra={forgot}
        />
      ) : (
        forgot && <div className="flex justify-end">{forgot}</div>
      )}
      <Button type="submit" variant="primary" busy={busy} className="w-full">
        {t("auth.pluginLogin.signIn")}
      </Button>
      {children}
    </form>
  );
}
