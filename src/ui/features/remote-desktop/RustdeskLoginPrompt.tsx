import { useId, useState } from "react";
import { PanePrompt } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { FormRow } from "@/components/form-row";
import { useTranslation } from "@/app-api";

export interface RustdeskPrompt {
  kind: "password" | "code";
  wrong: boolean;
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
