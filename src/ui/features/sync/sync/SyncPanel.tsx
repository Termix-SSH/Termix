import { formatDateTime } from "@/lib/format";
import { hostsChanged } from "@/lib/change-events";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Button } from "@/components/button";
import { Switch } from "@/components/switch";
import { Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { cn } from "@/lib/utils";
import { notifySyncChanged } from "@/api/linked-server";
import { invalidateServerStatusCache } from "@/api/hosts-request-cache";
import { LoadingState } from "@/components/loading-state";
import { useSyncStatus } from "./use-sync-status";
import { refreshSyncStatus, setSyncStatus } from "./status";
import {
  getSyncConflicts,
  getSyncErrors,
  retrySyncErrors,
  settleSyncConflict,
  settleAllSyncConflicts,
  syncNow,
  unlinkServer,
  updateSyncSettings,
  type SyncBasicAuth,
  type SyncClientCert,
  type SyncConflictItem,
  type SyncEntityInfo,
  type SyncErrorItem,
  type SyncProxyHeader,
  type SyncStatus,
} from "./api";
import { LinkServerDialog } from "./LinkServerDialog";
import { ProxySettingsFields } from "./ProxySettingsFields";
import { useTranslation } from "@/app-api";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  AlertIcon,
  CloudIcon,
  CloudOfflineIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import { Spinner } from "@/components/spinner";
import { desktopBridge } from "@/lib/desktop-bridge";
import type { DesktopPageSettings } from "@/types/desktop-bridge";

type DesktopSettings = Pick<DesktopPageSettings, "defaultConnectionOrigin">;

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Pane as="section" edge="top" className="flex flex-col gap-3 p-4">
      <div className="flex min-h-control items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-normal font-strong text-fg">{title}</h2>
          {description && (
            <p className="text-small text-fg-dim">{description}</p>
          )}
        </div>
        {action && <div className="flex shrink-0 gap-2">{action}</div>}
      </div>
      {children}
    </Pane>
  );
}

function SwitchLine({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-control items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col">
        <span className="text-normal text-fg">{label}</span>
        {hint && <span className="text-small text-fg-dim">{hint}</span>}
      </div>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function useRelativeTime() {
  const { t } = useTranslation();
  return (value: string | null | undefined) => {
    if (!value) return t("sync.never");
    const seconds = Math.max(
      0,
      Math.round((Date.now() - new Date(value).getTime()) / 1000),
    );
    if (seconds < 60) return t("sync.justNow");
    if (seconds < 3600)
      return t("sync.minutesAgo", { count: Math.round(seconds / 60) });
    if (seconds < 86400)
      return t("sync.hoursAgo", { count: Math.round(seconds / 3600) });
    return formatDateTime(value);
  };
}

function entityLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  entity: SyncEntityInfo,
): string {
  return t(`sync.entities.${entity.type}`, { defaultValue: entity.type });
}

export function SyncPanel() {
  const { t } = useTranslation();
  const status = useSyncStatus();
  const confirm = useConfirm();
  const relativeTime = useRelativeTime();
  const [linkOpen, setLinkOpen] = useState(false);
  const [reloginOpen, setReloginOpen] = useState(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [keepData, setKeepData] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflictItem[]>([]);
  const [errors, setErrors] = useState<SyncErrorItem[]>([]);
  const [desktopSettings, setDesktopSettings] = useState<DesktopSettings>({
    defaultConnectionOrigin: "local",
  });
  const [proxyDraft, setProxyDraft] = useState<{
    customHeaders: SyncProxyHeader[];
    basicAuth: SyncBasicAuth | null;
    clientCert: SyncClientCert | null;
    allowInvalidCertificate: boolean;
  } | null>(null);

  const apply = useCallback((next: SyncStatus) => {
    setSyncStatus(next);
    notifySyncChanged();
  }, []);

  useEffect(() => {
    desktopBridge()
      ?.invoke?.("get-desktop-settings")
      .then((settings) => {
        if (settings) setDesktopSettings(settings);
      })
      .catch(() => {});
  }, []);

  const conflictCount = status?.conflicts ?? 0;
  const errorCount = status?.errors ?? 0;
  useEffect(() => {
    if (!status?.linked) return;
    getSyncConflicts()
      .then(setConflicts)
      .catch(() => {});
  }, [status?.linked, conflictCount, status?.lastSyncAt]);
  useEffect(() => {
    if (!status?.linked) return;
    getSyncErrors()
      .then(setErrors)
      .catch(() => {});
  }, [status?.linked, errorCount, status?.lastSyncAt]);

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try {
      await action();
    } catch {
      toast.error(t("sync.actionFailed"));
    } finally {
      setBusy(null);
    }
  };

  const settleAll = async (keep: "mine" | "server") => {
    const ok = await confirm({
      title: t(
        keep === "mine" ? "sync.keepAllMineTitle" : "sync.keepAllServerTitle",
      ),
      description: t(
        keep === "mine" ? "sync.keepAllMineBody" : "sync.keepAllServerBody",
        { count: conflicts.length },
      ),
    });
    if (!ok) return;
    await run("conflicts:all", async () => {
      await settleAllSyncConflicts(keep);
      refreshSyncStatus();
    });
  };

  const groups = useMemo(() => {
    const byOwner = new Map<string, SyncEntityInfo[]>();
    for (const entity of status?.entities ?? []) {
      const key = entity.owner === "core" ? "core" : entity.owner;
      const list = byOwner.get(key) ?? [];
      list.push(entity);
      byOwner.set(key, list);
    }
    return [...byOwner.entries()].sort(([a], [b]) =>
      a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b),
    );
  }, [status?.entities]);

  if (!status) {
    return <LoadingState />;
  }

  const linkDialog = (
    <LinkServerDialog
      open={linkOpen}
      onOpenChange={setLinkOpen}
      onLinked={apply}
    />
  );

  if (!status.linked) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-2">
          <CloudOfflineIcon className="text-fg-dim" />
          <h2 className="text-normal font-strong text-fg">
            {t("sync.unlinkedTitle")}
          </h2>
        </div>
        <p className="text-normal text-fg-dim">{t("sync.unlinkedBody")}</p>
        <ul className="flex list-disc flex-col gap-1 ps-4 text-normal text-fg-dim">
          <li>{t("sync.unlinkedPointHosts")}</li>
          <li>{t("sync.unlinkedPointOffline")}</li>
          <li>{t("sync.unlinkedPointAccount")}</li>
        </ul>
        <Button
          variant="primary"
          className="self-start"
          onClick={() => setLinkOpen(true)}
        >
          <CloudIcon />
          {t("sync.linkButton")}
        </Button>
        {linkDialog}
      </div>
    );
  }

  const state = status.status ?? "idle";
  const stateText =
    state === "syncing"
      ? t("sync.state.syncing")
      : state === "offline"
        ? t("sync.state.offline")
        : state === "error"
          ? t("sync.state.error")
          : state === "signed_out"
            ? t("sync.state.signedOut")
            : t("sync.state.synced", { time: relativeTime(status.lastSyncAt) });

  const toggleType = (type: string, enabled: boolean) =>
    run(`type:${type}`, async () => {
      const disabled = new Set<string>(
        (status.entities ?? [])
          .filter((entity) => !entity.enabled)
          .map((entity) => entity.type),
      );
      if (enabled) disabled.delete(type);
      else disabled.add(type);
      apply(await updateSyncSettings({ disabledTypes: [...disabled] }));
    });

  const handleOriginChange = (origin: "local" | "remote") =>
    run("origin", async () => {
      const next = { ...desktopSettings, defaultConnectionOrigin: origin };
      await desktopBridge()?.invoke?.("save-desktop-settings", next);
      setDesktopSettings(next);
      invalidateServerStatusCache();
      hostsChanged.notify();
    });

  const draft = proxyDraft ?? {
    customHeaders: status.customHeaders ?? [],
    basicAuth: status.basicAuth ?? null,
    clientCert: status.clientCert ?? null,
    allowInvalidCertificate: !!status.allowInvalidCertificate,
  };

  const syncing = busy === "sync" || state === "syncing";

  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start gap-2">
          <CloudIcon className="mt-1 shrink-0 text-fg-dim" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-normal font-strong text-fg">
              {status.serverName || t("sync.server")}
            </span>
            <span className="break-all text-small text-fg-dim">
              {status.serverUrl}
            </span>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-2 text-normal">
          <div className="flex min-w-0 flex-col">
            <dt className="text-small text-fg-dim">{t("sync.account")}</dt>
            <dd className="truncate text-fg">
              {status.account?.username || "-"}
            </dd>
          </div>
          <div className="flex min-w-0 flex-col">
            <dt className="text-small text-fg-dim">{t("sync.status")}</dt>
            <dd
              className={cn(
                "flex items-center gap-1",
                state === "idle" || state === "syncing"
                  ? "text-fg"
                  : "text-error",
              )}
            >
              {state === "syncing" && <Spinner decorative />}
              {stateText}
            </dd>
          </div>
        </dl>
        {status.lastError && state !== "idle" && state !== "syncing" && (
          <p className="break-words text-small text-fg-dim">
            {status.lastError}
          </p>
        )}
        {!!status.pending && (
          <p className="text-small text-fg-dim">
            {t("sync.pending", { count: status.pending })}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {state === "signed_out" ? (
            <Button variant="primary" onClick={() => setReloginOpen(true)}>
              {t("sync.signInAgain")}
            </Button>
          ) : (
            <Button
              disabled={syncing}
              onClick={() =>
                run("sync", async () => {
                  apply(await syncNow());
                })
              }
            >
              {syncing ? <Spinner decorative /> : <SyncIcon />}
              {t("sync.syncNow")}
            </Button>
          )}
          <Button
            onClick={() => {
              setKeepData(true);
              setUnlinkOpen(true);
            }}
          >
            <XIcon />
            {t("sync.unlink")}
          </Button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <Section
          title={t("sync.conflictsTitle")}
          description={t("sync.conflictsDescription")}
          action={
            conflicts.length > 1 && (
              <>
                <Button
                  disabled={busy === "conflicts:all"}
                  onClick={() => void settleAll("mine")}
                >
                  {t("sync.keepAllMine")}
                </Button>
                <Button
                  disabled={busy === "conflicts:all"}
                  onClick={() => void settleAll("server")}
                >
                  {t("sync.keepAllServer")}
                </Button>
              </>
            )
          }
        >
          <div role="list" className="flex flex-col">
            {conflicts.map((conflict) => (
              <div
                key={conflict.id}
                role="listitem"
                className="flex min-h-row items-center justify-between gap-2"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-normal text-fg">
                    {conflict.name}
                  </span>
                  <span className="text-small text-fg-dim">
                    {t(`sync.entities.${conflict.entityType}`, {
                      defaultValue: conflict.entityType,
                    })}
                  </span>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    disabled={busy === `conflict:${conflict.id}`}
                    onClick={() =>
                      run(`conflict:${conflict.id}`, async () => {
                        await settleSyncConflict(conflict.id, "mine");
                        refreshSyncStatus();
                      })
                    }
                  >
                    {t("sync.keepMine")}
                  </Button>
                  <Button
                    disabled={busy === `conflict:${conflict.id}`}
                    onClick={() =>
                      run(`conflict:${conflict.id}`, async () => {
                        await settleSyncConflict(conflict.id, "server");
                        refreshSyncStatus();
                      })
                    }
                  >
                    {t("sync.keepServer")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {errors.length > 0 && (
        <Section
          title={t("sync.errorsTitle")}
          description={t("sync.errorsDescription")}
          action={
            <Button
              disabled={busy === "retry"}
              onClick={() =>
                run("retry", async () => {
                  apply(await retrySyncErrors());
                })
              }
            >
              {t("sync.retry")}
            </Button>
          }
        >
          <div role="list" className="flex flex-col gap-2">
            {errors.map((error) => (
              <div
                key={`${error.entityType}:${error.syncId}`}
                role="listitem"
                className="flex items-start gap-2"
              >
                <AlertIcon className="mt-1 shrink-0 text-error" />
                <div className="flex min-w-0 flex-col">
                  <span className="text-normal text-fg">
                    {t(`sync.entities.${error.entityType}`, {
                      defaultValue: error.entityType,
                    })}
                  </span>
                  <span className="break-words text-small text-fg-dim">
                    {t(`sync.errorReasons.${error.reason}`, {
                      defaultValue: error.reason ?? "",
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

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
                disabled={busy === `type:${entity.type}`}
                onChange={(checked) => void toggleType(entity.type, checked)}
              />
            ))}
          </div>
        ))}
        <p className="text-small text-fg-dim">{t("sync.localOnlyHint")}</p>
      </Section>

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
                  apply(await updateSyncSettings(proxyDraft));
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

      <LinkServerDialog
        open={reloginOpen}
        onOpenChange={setReloginOpen}
        onLinked={apply}
        relogin={status.serverUrl ? { serverUrl: status.serverUrl } : undefined}
      />

      <InlineView
        open={unlinkOpen}
        onOpenChange={setUnlinkOpen}
        title={t("sync.unlinkTitle")}
        footer={
          <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
            <Button onClick={() => setUnlinkOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              disabled={busy === "unlink"}
              onClick={() =>
                run("unlink", async () => {
                  apply(await unlinkServer(keepData));
                  setUnlinkOpen(false);
                  toast.success(t("sync.unlinked"));
                })
              }
            >
              {busy === "unlink" && <Spinner decorative />}
              {t("sync.unlink")}
            </Button>
          </div>
        }
      >
        <p className="text-normal text-fg-dim">{t("sync.unlinkDescription")}</p>
        <SwitchLine
          label={t("sync.unlinkKeepTitle")}
          hint={
            keepData ? t("sync.unlinkKeepBody") : t("sync.unlinkRemoveBody")
          }
          checked={keepData}
          onChange={setKeepData}
        />
      </InlineView>

      {linkDialog}
    </div>
  );
}
