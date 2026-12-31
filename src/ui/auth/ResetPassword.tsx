import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/alert";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import {
  completePasswordReset,
  initiatePasswordReset,
  verifyPasswordResetCode,
} from "@/api/auth-api";
import { UsernameRow } from "./login-fields";
import { usePasswordRules } from "./password-rules";

type Step = "name" | "code" | "password";

/**
 * Forgot password: the user name, then the code from the email or the server
 * log, then a new password and what happens to the saved data. The first
 * answers read the same whether the account exists.
 */
export function ResetPassword({
  username,
  onUsername,
  onError,
  onDone,
  onBack,
}: {
  username: string;
  onUsername: (value: string) => void;
  onError: (error: unknown, fallbackKey: string) => void;
  onDone: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { minLength } = usePasswordRules();
  const [step, setStep] = useState<Step>("name");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [byEmail, setByEmail] = useState(false);
  const [token, setToken] = useState("");
  const [deletesData, setDeletesData] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [tried, setTried] = useState(false);

  const run = async (work: () => Promise<void>, fallbackKey: string) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      onError(error, fallbackKey);
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!username.trim()) return;
    void run(async () => {
      const res = await initiatePasswordReset(username.trim());
      setByEmail(res.byEmail === true);
      setTried(false);
      setStep("code");
    }, "errors.failedPasswordReset");
  };

  const checkCode = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const res = await verifyPasswordResetCode(username.trim(), code);
      setToken(String(res.tempToken ?? ""));
      setDeletesData(res.deletesData === true);
      setStep("password");
    }, "errors.failedVerifyCode");
  };

  const short = password.length < minLength;
  const mismatch = password !== confirm;
  const save = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (short || mismatch) return;
    void run(async () => {
      await completePasswordReset(
        username.trim(),
        token,
        password,
        deletesData,
      );
      onDone();
    }, "errors.failedCompleteReset");
  };

  const back = (
    <Button
      type="button"
      variant="ghost"
      className="w-full"
      disabled={busy}
      onClick={step === "code" ? () => setStep("name") : onBack}
    >
      {t("common.back")}
    </Button>
  );

  if (step === "name") {
    return (
      <form onSubmit={sendCode} className="flex flex-col gap-3" noValidate>
        <p className="text-normal text-fg-dim">{t("auth.resetCodeDesc")}</p>
        <UsernameRow
          id="reset-user"
          value={username}
          onChange={onUsername}
          disabled={busy}
          autoFocus
          error={tried && !username.trim() ? t("errors.requiredField") : null}
        />
        <Button type="submit" variant="primary" busy={busy} className="w-full">
          {t("auth.sendResetCode")}
        </Button>
        {back}
      </form>
    );
  }
  if (step === "code") {
    return (
      <form onSubmit={checkCode} className="flex flex-col gap-3" noValidate>
        <p className="text-normal text-fg-dim">
          {t(byEmail ? "auth.resetCodeMailed" : "auth.resetCodeSent")}
        </p>
        <FormRow label={t("auth.resetCode")} htmlFor="reset-code">
          <Input
            id="reset-code"
            name="one-time-code"
            autoComplete="one-time-code"
            inputMode="numeric"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            maxLength={6}
            className="font-mono"
            disabled={busy}
            autoFocus
          />
        </FormRow>
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={code.length !== 6}
          className="w-full"
        >
          {t("auth.verifyCodeButton")}
        </Button>
        {back}
      </form>
    );
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-3" noValidate>
      {deletesData ? (
        <Alert variant="destructive">
          <AlertDescription>{t("auth.resetDeletesData")}</AlertDescription>
        </Alert>
      ) : (
        <p className="text-normal text-fg-dim">{t("auth.resetKeepsData")}</p>
      )}
      <FormRow
        label={t("auth.newPassword")}
        htmlFor="reset-pass"
        hint={t("auth.minChars", { min: minLength })}
        error={
          tried && short ? t("errors.minLength", { min: minLength }) : null
        }
      >
        <PasswordInput
          id="reset-pass"
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
          autoFocus
        />
      </FormRow>
      <FormRow
        label={t("auth.confirmNewPassword")}
        htmlFor="reset-confirm"
        error={
          tried && !short && mismatch ? t("errors.passwordMismatch") : null
        }
      >
        <PasswordInput
          id="reset-confirm"
          name="confirm-password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          disabled={busy}
        />
      </FormRow>
      <Button
        type="submit"
        variant={deletesData ? "danger" : "primary"}
        busy={busy}
        className="w-full"
      >
        {t(deletesData ? "auth.resetAndDelete" : "auth.resetPasswordButton")}
      </Button>
      {back}
    </form>
  );
}
