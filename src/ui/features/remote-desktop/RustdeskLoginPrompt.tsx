import { useId, useState } from "react";
import { PanePrompt } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { FormRow } from "@/components/form-row";
import { useTranslation } from "@/app-api";

/** What the engine sends when RustDesk wants a password or a code. */
const LOGIN_ERRORS: Record<string, RustdeskPrompt> = {
  "rustdesk-password-required": { kind: "password", wrong: false },
  "rustdesk-password-wrong": { kind: "password", wrong: true },
  "rustdesk-2fa-required": { kind: "code", wrong: false },
  "rustdesk-2fa-wrong": { kind: "code", wrong: true },
};

export interface RustdeskPrompt {
  kind: "password" | "code";
  wrong: boolean;
}

/** The prompt a session error asks for, if it asks for one. */
export function rustdeskPromptFor(error: string): RustdeskPrompt | null {
  const code = error.trim();
  return Object.hasOwn(LOGIN_ERRORS, code) ? LOGIN_ERRORS[code] : null;
}

/** Asks for the RustDesk password or 2FA code, for this session only. */
export function RustdeskLoginPrompt({
  prompt,
  onSubmit,
  onCancel,
}: {
  prompt: RustdeskPrompt;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [value, setValue] = useState("");
  const code = prompt.kind === "code";
  const key = code ? "code" : "password";
  const text = `remoteDesktop.rustdesk.${key}`;
  return (
    <PanePrompt
      open
      layer="connection"
      title={t(`${text}Title`)}
      description={t(`${text}Description`)}
      onCancel={onCancel}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form={`${id}-form`}
            variant="primary"
            disabled={!value.trim()}
          >
            {t("remoteDesktop.connect")}
          </Button>
        </>
      }
    >
      <form
        id={`${id}-form`}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSubmit(code ? value.trim() : value);
        }}
      >
        <FormRow
          label={t(code ? `${text}` : "hosts.guac.password")}
          htmlFor={`${id}-value`}
          error={prompt.wrong && !value ? t(`${text}Wrong`) : undefined}
        >
          {code ? (
            <Input
              id={`${id}-value`}
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          ) : (
            <PasswordInput
              id={`${id}-value`}
              autoFocus
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </FormRow>
      </form>
    </PanePrompt>
  );
}
