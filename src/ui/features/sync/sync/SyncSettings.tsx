import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { invalidateServerStatusCache } from "@/api/hosts-request-cache";
import { Button } from "@/components/button";
import { ToolbarSelect } from "@/components/panel-layout";
import { hostsChanged } from "@/lib/change-events";
import { desktopBridge } from "@/lib/desktop-bridge";
import type { DesktopPageSettings } from "@/types/desktop-bridge";
import {
  updateSyncSettings,
  type SyncBasicAuth,
  type SyncClientCert,
  type SyncEntityInfo,
  type SyncProxyHeader,
  type SyncStatus,
} from "./api";
import { Section, SwitchLine } from "./PanelParts";
import { ProxySettingsFields } from "./ProxySettingsFields";
import { usePanelAction } from "./use-panel-action";

type DesktopSettings = Pick<DesktopPageSettings, "defaultConnectionOrigin">;

interface SettingsProps {
  status: SyncStatus;
  onStatus: (status: SyncStatus) => void;
}

function entityLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  entity: SyncEntityInfo,
): string {
  return t(`sync.entities.${entity.type}`, { defaultValue: entity.type });
}

export function WhatSyncs({ status, onStatus }: SettingsProps) {
  const { t } = useTranslation();
  const { busy, run } = usePanelAction();
  const groups = useMemo(() => {
    const byOwner = new Map<string, SyncEntityInfo[]>();
    for (const entity of status.entities ?? []) {
      const key = entity.owner === "core" ? "core" : entity.owner;
      const list = byOwner.get(key) ?? [];
      list.push(entity);
      byOwner.set(key, list);
    }
    return [...byOwner.entries()].sort(([a], [b]) =>
      a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b),
    );
  }, [status.entities]);

  const toggleType = (type: string, enabled: boolean) =>
    run(`type:${type}`, async () => {
      const disabled = new Set<string>(
        (status.entities ?? [])
          .filter((entity) => !entity.enabled)
          .map((entity) => entity.type),
      );
      if (enabled) disabled.delete(type);
      else disabled.add(type);
      onStatus(await updateSyncSettings({ disabledTypes: [...disabled] }));
    });

  return (
    <Section
      title={t("sync.whatSyncs")}
      description={t("sync.whatSyncsDescription")}
    >
      {groups.map(([owner, entities]) => (
        <div key={owner} className="flex flex-col gap-1">
          <h3 className="text-small text-fg-dim">
            {owner === "core"
              ? t("sync.coreGroup")
              : (entities[0]?.ownerName ?? owner)}
          </h3>
          {entities.map((entity) => (
            <SwitchLine
              key={entity.type}
              label={entityLabel(t, entity)}
              hint={
                !entity.onServer
                  ? t("sync.notOnServer")
                  : !entity.onDevice
                    ? t("sync.notOnDevice")
                    : undefined
              }
              checked={entity.enabled}
              disabled={busy !== null}
              onChange={(checked) => void toggleType(entity.type, checked)}
            />
          ))}
        </div>
      ))}
      <p className="text-small text-fg-dim">{t("sync.localOnlyHint")}</p>
    </Section>
  );
}

export function ConnectionStart() {
  const { t } = useTranslation();
  const { run } = usePanelAction();
  const [desktopSettings, setDesktopSettings] = useState<DesktopSettings>({
    defaultConnectionOrigin: "local",
  });
  useEffect(() => {
    desktopBridge()
      ?.invoke?.("get-desktop-settings")
      .then((settings) => {
        if (settings) setDesktopSettings(settings);
      })
      .catch(() => {});
  }, []);

  const handleOriginChange = (origin: "local" | "remote") =>
    run("origin", async () => {
      const next = { ...desktopSettings, defaultConnectionOrigin: origin };
      await desktopBridge()?.invoke?.("save-desktop-settings", next);
      setDesktopSettings(next);
      invalidateServerStatusCache();
      hostsChanged.notify();
    });

  return (
    <Section
      title={t("sync.originTitle")}
      description={t("sync.originDescription")}
    >
      <ToolbarSelect<"local" | "remote">
        label={t("sync.originTitle")}
        value={desktopSettings.defaultConnectionOrigin}
        onChange={(origin) => void handleOriginChange(origin)}
        options={[
          { value: "local", label: t("sync.originLocal") },
          { value: "remote", label: t("sync.originRemote") },
        ]}
        className="self-start"
      />
    </Section>
  );
}

export function ReverseProxy({ status, onStatus }: SettingsProps) {
  const { t } = useTranslation();
  const { busy, run } = usePanelAction();
  const [proxyDraft, setProxyDraft] = useState<{
    customHeaders: SyncProxyHeader[];
    basicAuth: SyncBasicAuth | null;
    clientCert: SyncClientCert | null;
    allowInvalidCertificate: boolean;
  } | null>(null);
  const draft = proxyDraft ?? {
    customHeaders: status.customHeaders ?? [],
    basicAuth: status.basicAuth ?? null,
    clientCert: status.clientCert ?? null,
    allowInvalidCertificate: !!status.allowInvalidCertificate,
  };

  return (
    <Section
      title={t("sync.proxy.title")}
      description={t("sync.proxy.description")}
      action={
        proxyDraft && (
          <Button
            variant="primary"
            disabled={busy === "proxy"}
            onClick={() =>
              run("proxy", async () => {
                onStatus(await updateSyncSettings(proxyDraft));
                setProxyDraft(null);
                toast.success(t("sync.proxy.saved"));
              })
            }
          >
            {t("common.save")}
          </Button>
        )
      }
    >
      <ProxySettingsFields
        customHeaders={draft.customHeaders}
        basicAuth={draft.basicAuth}
        clientCert={draft.clientCert}
        onChange={(next) => setProxyDraft({ ...draft, ...next })}
        serverUrl={status.serverUrl ?? undefined}
      />
      <SwitchLine
        label={t("sync.proxy.allowInvalidCertificate")}
        hint={t("sync.proxy.allowInvalidCertificateHint")}
        checked={draft.allowInvalidCertificate}
        onChange={(checked) =>
          setProxyDraft({ ...draft, allowInvalidCertificate: checked })
        }
      />
    </Section>
  );
}
