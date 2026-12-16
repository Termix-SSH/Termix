import React, { useState } from "react";
import { Button } from "@/components/button.tsx";
import { PasswordInput } from "@/components/password-input.tsx";
import { Label } from "@/components/label.tsx";
import { PanePrompt } from "@/components/surface/surface-scope";
import {
  PROMPT_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/tabs.tsx";
import { AlertIcon, ShieldCheckIcon, UploadIcon } from "@/components/icons";
import { useTranslation } from "react-i18next";
import { Textarea } from "@/components/textarea";

interface SSHAuthDialogProps {
  isOpen: boolean;
  reason: "no_keyboard" | "auth_failed" | "timeout";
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

  return (
    <PanePrompt
      open
      layer="connection"
      backgroundColor={backgroundColor}
      icon={<ShieldCheckIcon className="size-icon" />}
      title={t("auth.sshAuthenticationRequired")}
      description={<span className="font-mono">{hostDisplay}</span>}
    >
      <form onSubmit={handleSubmit}>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <AlertIcon
              className={`size-icon shrink-0 mt-1 ${reason === "auth_failed" ? "text-error" : "text-accent-brand"}`}
            />
            <div>
              <p
                className={`text-normal font-strong ${reason === "auth_failed" ? "text-error" : ""}`}
              >
                {getReasonMessage()}
              </p>
              <p
                className={`text-small mt-1 ${reason === "auth_failed" ? "text-error" : "text-fg-dim"}`}
              >
                {getReasonDescription()}
              </p>
            </div>
          </div>

          <Tabs
            value={authTab}
            onValueChange={(v) => setAuthTab(v as "password" | "key")}
          >
            <TabsList className="w-full">
              <TabsTrigger
                value="password"
                className="flex-1 rounded-none text-small font-strong"
              >
                {t("credentials.password")}
              </TabsTrigger>
              <TabsTrigger
                value="key"
                className="flex-1 rounded-none text-small font-strong"
              >
                {t("credentials.sshKey")}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="password" className="mt-3 flex flex-col gap-2">
              <Label className="text-small text-fg-dim">
                {t("credentials.password")}
              </Label>
              <PasswordInput
                placeholder={t("placeholders.enterPassword")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus
                className="text-small"
              />
              <p className="text-small text-fg-dim">
                {t("auth.sshPasswordDescription")}
              </p>
            </TabsContent>

            <TabsContent value="key" className="mt-3 flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <Label className="text-small text-fg-dim">
                  {t("credentials.sshPrivateKey")}
                </Label>
                <div className="relative">
                  <input
                    id="key-upload"
                    type="file"
                    accept="*,.pem,.key,.ppk,.txt"
                    onChange={handleKeyFileUpload}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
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
                  rows={8}
                  spellCheck={false}
                  className="resize-none font-mono text-small"
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label className="text-small text-fg-dim">
                  {t("credentials.keyPassword")} ({t("common.optional")})
                </Label>
                <PasswordInput
                  placeholder={t("placeholders.keyPassword")}
                  value={keyPassword}
                  onChange={(e) => setKeyPassword(e.target.value)}
                  className="text-small"
                />
                <p className="text-small text-fg-dim">
                  {t("auth.sshKeyPasswordDescription")}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label className="text-small text-fg-dim">
                  {t("credentials.password")} ({t("common.optional")})
                </Label>
                <PasswordInput
                  placeholder={t("placeholders.enterPassword")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="text-small"
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>

        <div className="flex justify-end gap-2 pt-3">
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
