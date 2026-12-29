import React, { useState } from "react";
import { Button, ButtonGroup } from "@/components/button.tsx";
import { PasswordInput } from "@/components/password-input.tsx";
import { Label } from "@/components/label.tsx";
import { PanePrompt } from "@/components/surface/surface-scope";
import {
  PROMPT_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import { KeyIcon, UploadIcon } from "@/components/icons";
import { useTranslation } from "react-i18next";
import { Textarea } from "@/components/textarea";
import type { AuthDialogReason } from "./auth-reason";

interface SSHAuthDialogProps {
  isOpen: boolean;
  reason: AuthDialogReason;
  onSubmit: (credentials: {
    password?: string;
    sshKey?: string;
    keyPassword?: string;
  }) => void;
  onCancel: () => void;
  hostInfo: {
    ip: string;
    port: number;
    username: string;
    name?: string;
  };
  backgroundColor?: string;
}

export function SSHAuthDialog({
  isOpen,
  reason,
  onSubmit,
  onCancel,
  hostInfo,
  backgroundColor,
}: SSHAuthDialogProps) {
  const { t } = useTranslation();
  const [authTab, setAuthTab] = useState<"password" | "key">("password");
  const [password, setPassword] = useState("");
  const [sshKey, setSshKey] = useState("");
  const [keyPassword, setKeyPassword] = useState("");
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const hostDisplay = hostInfo.name
    ? `${hostInfo.name} (${hostInfo.username}@${hostInfo.ip}:${hostInfo.port})`
    : `${hostInfo.username}@${hostInfo.ip}:${hostInfo.port}`;

  const getReasonMessage = () => {
    switch (reason) {
      case "no_keyboard":
        return t("auth.sshNoKeyboardInteractive");
      case "auth_failed":
        return t("auth.sshAuthenticationFailed");
      case "timeout":
        return t("auth.sshAuthenticationTimeout");
      default:
        return t("auth.sshAuthenticationRequired");
    }
  };

  const getReasonDescription = () => {
    switch (reason) {
      case "no_keyboard":
        return t("auth.sshNoKeyboardInteractiveDescription");
      case "auth_failed":
        return t("auth.sshAuthFailedDescription");
      case "timeout":
        return t("auth.sshTimeoutDescription");
      default:
        return t("auth.sshProvideCredentialsDescription");
    }
  };

  const canSubmit = () =>
    authTab === "password" ? password !== "" : sshKey.trim() !== "";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const credentials: {
        password?: string;
        sshKey?: string;
        keyPassword?: string;
      } = {};
      if (authTab === "password") {
        if (password !== "") credentials.password = password;
      } else {
        if (sshKey.trim()) {
          credentials.sshKey = sshKey;
          if (password !== "") credentials.password = password;
          if (keyPassword.trim()) credentials.keyPassword = keyPassword;
        }
      }
      onSubmit(credentials);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (file) {
      try {
        setSshKey(await file.text());
      } catch (error) {
        console.error("Failed to read SSH key file:", error);
      }
    }
  };

  const field = (label: string, input: React.ReactNode, hint?: string) => (
    <div className="flex flex-col gap-1">
      <Label className="text-small text-fg-dim">{label}</Label>
      {input}
      {hint && <p className="text-small text-fg-dim">{hint}</p>}
    </div>
  );

  return (
    <PanePrompt
      open
      layer="connection"
      backgroundColor={backgroundColor}
      icon={<KeyIcon className="size-icon" />}
      title={getReasonMessage()}
      description={
        <div className="flex flex-col gap-1">
          <span className={reason === "auth_failed" ? "text-error" : undefined}>
            {getReasonDescription()}
          </span>
          <span className="truncate font-mono text-small">{hostDisplay}</span>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <ButtonGroup<"password" | "key">
          tabs
          label={t("auth.sshAuthenticationRequired")}
          value={authTab}
          onChange={setAuthTab}
          className="w-full [&>*]:flex-1"
          items={[
            { value: "password", label: t("credentials.password") },
            { value: "key", label: t("credentials.sshKey") },
          ]}
        />

        {authTab === "password" ? (
          field(
            t("credentials.password"),
            <PasswordInput
              aria-label={t("placeholders.enterPassword")}
              placeholder={t("placeholders.enterPassword")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />,
            t("auth.sshPasswordDescription"),
          )
        ) : (
          <>
            {field(
              t("credentials.sshPrivateKey"),
              <>
                <div className="relative">
                  <input
                    id="key-upload"
                    type="file"
                    accept="*,.pem,.key,.ppk,.txt"
                    onChange={handleKeyFileUpload}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                  <Button type="button" className="w-full justify-start">
                    <UploadIcon />
                    <span className="truncate">
                      {t("credentials.uploadPrivateKeyFile")}
                    </span>
                  </Button>
                </div>
                <Textarea
                  aria-label={t("placeholders.pastePrivateKey")}
                  value={sshKey}
                  onChange={(e) => setSshKey(e.target.value)}
                  placeholder={t("placeholders.pastePrivateKey")}
                  rows={6}
                  spellCheck={false}
                  className="resize-none font-mono text-small"
                />
              </>,
            )}
            {field(
              `${t("credentials.keyPassword")} (${t("common.optional")})`,
              <PasswordInput
                aria-label={t("placeholders.keyPassword")}
                placeholder={t("placeholders.keyPassword")}
                value={keyPassword}
                onChange={(e) => setKeyPassword(e.target.value)}
              />,
              t("auth.sshKeyPasswordDescription"),
            )}
            {field(
              `${t("credentials.password")} (${t("common.optional")})`,
              <PasswordInput
                aria-label={t("placeholders.enterPassword")}
                placeholder={t("placeholders.enterPassword")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />,
            )}
          </>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className={PROMPT_BUTTON}
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={!canSubmit() || loading}
            className={PROMPT_PRIMARY_BUTTON}
          >
            {loading ? t("common.connecting") : t("common.connect")}
          </button>
        </div>
      </form>
    </PanePrompt>
  );
}
