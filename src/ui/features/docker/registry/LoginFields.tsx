import React from "react";
import { useTranslation } from "@/app-api";
import { Checkbox } from "@/components/checkbox";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import { useLoginCredentials, type LoginForm } from "./login";

/** A check box with its words, under a control. */
export function CheckLine({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-normal text-fg">
      <Checkbox
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

/** Which login to pull with: the saved one, a credential, or typed here. */
export function LoginFields({
  value,
  onChange,
  allowDefault = true,
}: {
  value: LoginForm;
  onChange: (value: LoginForm) => void;
  /** False where a login has to be given. */
  allowDefault?: boolean;
}) {
  const { t } = useTranslation();
  const id = React.useId();
  const credentials = useLoginCredentials(value.mode === "credential");
  const set = (patch: Partial<LoginForm>) => onChange({ ...value, ...patch });

  return (
    <>
      <FormRow label={t("docker.registry.login")}>
        <Select
          value={value.mode}
          onValueChange={(mode) => set({ mode: mode as LoginForm["mode"] })}
          options={[
            ...(allowDefault
              ? [{ value: "default", label: t("docker.registry.useSaved") }]
              : []),
            { value: "credential", label: t("docker.registry.credential") },
            { value: "typed", label: t("docker.registry.typed") },
          ]}
        />
      </FormRow>
      {value.mode === "credential" && (
        <FormRow
          label={t("docker.registry.credentialLabel")}
          hint={
            credentials.length === 0
              ? t("docker.registry.noCredentials")
              : undefined
          }
        >
          <Select
            value={value.credentialId}
            onValueChange={(credentialId) => set({ credentialId })}
            placeholder={t("docker.registry.pickCredential")}
            options={credentials.map((item) => ({
              value: item.id,
              label: item.username
                ? `${item.name || item.username} (${item.username})`
                : item.name,
            }))}
          />
        </FormRow>
      )}
      {value.mode === "typed" && (
        <>
          <FormRow label={t("docker.registry.username")} htmlFor={`${id}-user`}>
            <Input
              id={`${id}-user`}
              value={value.username}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => set({ username: event.target.value })}
            />
          </FormRow>
          <FormRow
            label={t("docker.registry.password")}
            htmlFor={`${id}-password`}
          >
            <PasswordInput
              id={`${id}-password`}
              value={value.password}
              onChange={(event) => set({ password: event.target.value })}
            />
          </FormRow>
        </>
      )}
      {value.mode !== "default" && (
        <FormRow label="">
          <div className="flex flex-col gap-1">
            {value.mode === "credential" && allowDefault && (
              <CheckLine
                checked={value.remember}
                onChange={(remember) => set({ remember })}
              >
                {t("docker.registry.remember")}
              </CheckLine>
            )}
            <CheckLine checked={value.keep} onChange={(keep) => set({ keep })}>
              {t("docker.registry.keep")}
            </CheckLine>
          </div>
        </FormRow>
      )}
    </>
  );
}
