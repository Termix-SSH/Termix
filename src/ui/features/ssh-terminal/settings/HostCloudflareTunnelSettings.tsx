import { useState } from "react";
import { CloudIcon, EyeClosedIcon, EyeIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { useTranslation, type HostEditorSectionProps } from "@/app-api";

import { kit } from "@/components/kit-looks";
const PLUGIN_ID = "ssh-terminal";

type HostPluginSettings = Record<string, Record<string, unknown>>;

function isRedactedSecret(value: unknown): value is { set: boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    typeof (value as { set?: unknown }).set === "boolean"
  );
}

export function HostCloudflareTunnelSettings({
  form: _form,
  updateForm,
}: Pick<HostEditorSectionProps, "form" | "updateForm" | "host">) {
  const { t } = useTranslation();
  const [showSecret, setShowSecret] = useState(false);
  const [isEditingSecret, setIsEditingSecret] = useState(false);

  const stored = ((_form?.pluginSettings as HostPluginSettings)?.[PLUGIN_ID] ??
    {}) as Record<string, unknown>;

  const enabled = stored.cloudflareTunnelEnabled === true;
  const port =
    typeof stored.cloudflareTunnelPort === "number"
      ? stored.cloudflareTunnelPort
      : 443;
  const clientId = (stored.cloudflareTunnelClientId as string) || "";
  const rawSecret = stored.cloudflareTunnelClientSecret;

  const isRedacted = isRedactedSecret(rawSecret);
  const isSecretConfigured = isRedacted && rawSecret.set;

  // Clean string representation for typing: ensure object or "[object Object]" is never passed to input value
  const secretText =
    typeof rawSecret === "string" && rawSecret !== "[object Object]"
      ? rawSecret
      : "";

  const write = (values: Record<string, unknown>) =>
    updateForm((current) => {
      const all = (current.pluginSettings ?? {}) as HostPluginSettings;
      return {
        ...current,
        pluginSettings: {
          ...all,
          [PLUGIN_ID]: { ...(all[PLUGIN_ID] ?? {}), ...values },
        },
      };
    });

  return (
    <SectionCard
      title={t("terminal.cloudflareTunnelTitle")}
      icon={<CloudIcon className="size-icon" />}
    >
      <SettingRow
        label={t("terminal.enableCloudflareTunnel")}
        description={t("terminal.enableCloudflareTunnelDesc")}
      >
        <FakeSwitch
          checked={enabled}
          onChange={(checked) => write({ cloudflareTunnelEnabled: checked })}
        />
      </SettingRow>

      {enabled && (
        <>
          <SettingRow
            label={t("terminal.cloudflareTunnelPort")}
            description={t("terminal.cloudflareTunnelPortDesc")}
          >
            <Input
              type="number"
              value={port}
              onChange={(e) =>
                write({
                  cloudflareTunnelPort: e.target.value
                    ? Number(e.target.value)
                    : 443,
                })
              }
              placeholder="443"
              className="max-w-side-list"
            />
          </SettingRow>

          <SettingRow
            label={t("terminal.cloudflareTunnelClientId")}
            description={t("terminal.cloudflareTunnelClientIdDesc")}
          >
            <Input
              value={clientId}
              onChange={(e) =>
                write({ cloudflareTunnelClientId: e.target.value })
              }
              placeholder="xxxxxxxx.access"
              className="max-w-side-list"
            />
          </SettingRow>

          <SettingRow
            label={t("terminal.cloudflareTunnelClientSecret")}
            description={t("terminal.cloudflareTunnelClientSecretDesc")}
          >
            {isSecretConfigured && !isEditingSecret ? (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-small text-fg-dim font-mono px-2 py-1 ${kit.hoverFill}`}
                >
                  •••••••• ({t("terminal.secretSaved")})
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-control text-small"
                  onClick={() => {
                    setIsEditingSecret(true);
                    write({ cloudflareTunnelClientSecret: "" });
                  }}
                >
                  {t("terminal.secretReplace")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-control text-small text-fg-dim hover:text-error"
                  onClick={() => {
                    setIsEditingSecret(false);
                    write({ cloudflareTunnelClientSecret: "" });
                  }}
                >
                  {t("terminal.secretClear")}
                </Button>
              </div>
            ) : (
              <div className="flex max-w-side-list items-center gap-2 w-full">
                <div className="relative flex-1">
                  <Input
                    type={showSecret ? "text" : "password"}
                    value={secretText}
                    onChange={(e) =>
                      write({ cloudflareTunnelClientSecret: e.target.value })
                    }
                    placeholder={
                      isSecretConfigured
                        ? t(
                            "terminal.cloudflareTunnelClientSecretPlaceholderNew",
                          )
                        : t("terminal.cloudflareTunnelClientSecretPlaceholder")
                    }
                    className="pr-6"
                    autoFocus={isSecretConfigured && isEditingSecret}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setShowSecret((prev) => !prev)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 h-control w-control text-fg-dim hover:text-fg"
                    aria-label={
                      showSecret
                        ? t("terminal.hideSecret")
                        : t("terminal.showSecret")
                    }
                  >
                    {showSecret ? (
                      <EyeClosedIcon className="h-4 w-4" />
                    ) : (
                      <EyeIcon className="h-4 w-4" />
                    )}
                  </Button>
                </div>
                {isSecretConfigured && isEditingSecret && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-control text-small"
                    onClick={() => {
                      setIsEditingSecret(false);
                      write({ cloudflareTunnelClientSecret: { set: true } });
                    }}
                  >
                    {t("terminal.secretCancel")}
                  </Button>
                )}
              </div>
            )}
          </SettingRow>
        </>
      )}
    </SectionCard>
  );
}
