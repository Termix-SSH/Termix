import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { notifySyncChanged } from "@/api/linked-server";
import { Button } from "@/components/button";
import {
  CloudIcon,
  CloudOfflineIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { Spinner } from "@/components/spinner";
import { InlineView } from "@/components/surface/surface-scope";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { syncNow, unlinkServer, type SyncStatus } from "./api";
import { LinkServerDialog } from "./LinkServerDialog";
import { SwitchLine } from "./PanelParts";
import { SyncConflicts, SyncErrors } from "./SyncIssues";
import { ConnectionStart, ReverseProxy, WhatSyncs } from "./SyncSettings";
import { setSyncStatus } from "./status";
import { usePanelAction } from "./use-panel-action";
import { useSyncStatus } from "./use-sync-status";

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

function stateText(
  t: (key: string, options?: Record<string, unknown>) => string,
  state: NonNullable<SyncStatus["status"]>,
  synced: string,
): string {
  if (state === "idle") return t("sync.state.synced", { time: synced });
  return t(`sync.state.${state === "signed_out" ? "signedOut" : state}`);
}

function NotLinked({ onStatus }: { onStatus: (status: SyncStatus) => void }) {
  const { t } = useTranslation();
  const [linkOpen, setLinkOpen] = useState(false);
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
      <LinkServerDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        onLinked={onStatus}
      />
    </div>
  );
}

function LinkedServer({
  status,
  onStatus,
  onSignIn,
  onUnlink,
}: {
  status: SyncStatus;
  onStatus: (status: SyncStatus) => void;
  onSignIn: () => void;
  onUnlink: () => void;
}) {
  const { t } = useTranslation();
  const relativeTime = useRelativeTime();
  const { busy, run } = usePanelAction();
  const state = status.status ?? "idle";
  const working = state === "idle" || state === "syncing";
  const syncing = busy === "sync" || state === "syncing";
  return (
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
              working ? "text-fg" : "text-error",
            )}
          >
            {state === "syncing" && <Spinner decorative />}
            {stateText(t, state, relativeTime(status.lastSyncAt))}
          </dd>
        </div>
      </dl>
      {status.lastError && !working && (
        <p className="break-words text-small text-fg-dim">{status.lastError}</p>
      )}
      {!!status.pending && (
        <p className="text-small text-fg-dim">
          {t("sync.pending", { count: status.pending })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {state === "signed_out" ? (
          <Button variant="primary" onClick={onSignIn}>
            {t("sync.signInAgain")}
          </Button>
        ) : (
          <Button
            disabled={syncing}
            onClick={() =>
              run("sync", async () => {
                onStatus(await syncNow());
              })
            }
          >
            {syncing ? <Spinner decorative /> : <SyncIcon />}
            {t("sync.syncNow")}
          </Button>
        )}
        <Button onClick={onUnlink}>
          <XIcon />
          {t("sync.unlink")}
        </Button>
      </div>
    </div>
  );
}

function UnlinkView({
  status,
  onStatus,
  onClose,
}: {
  status: SyncStatus;
  onStatus: (status: SyncStatus) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { busy, run } = usePanelAction();
  const [keepData, setKeepData] = useState(true);
  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("sync.unlinkTitle")}
      footer={
        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            disabled={busy === "unlink"}
            onClick={() =>
              run("unlink", async () => {
                onStatus(await unlinkServer(keepData));
                onClose();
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
        hint={keepData ? t("sync.unlinkKeepBody") : t("sync.unlinkRemoveBody")}
        checked={keepData}
        onChange={setKeepData}
      />
      {!!status.conflicts && (
        <p className="text-normal text-fg">
          {t("sync.unlinkConflicts", { count: status.conflicts })}
        </p>
      )}
      {!keepData && !!status.pending && (
        <p className="text-normal text-fg">
          {t("sync.unlinkPending", { count: status.pending })}
        </p>
      )}
    </InlineView>
  );
}

export function SyncPanel() {
  const status = useSyncStatus();
  const [open, setOpen] = useState<"signIn" | "unlink" | null>(null);
  const apply = useCallback((next: SyncStatus) => {
    setSyncStatus(next);
    notifySyncChanged();
  }, []);

  if (!status) return <LoadingState />;
  if (!status.linked) return <NotLinked onStatus={apply} />;
  return (
    <div className="flex flex-col">
      <LinkedServer
        status={status}
        onStatus={apply}
        onSignIn={() => setOpen("signIn")}
        onUnlink={() => setOpen("unlink")}
      />
      <SyncConflicts status={status} />
      <SyncErrors status={status} onStatus={apply} />
      <WhatSyncs status={status} onStatus={apply} />
      <ConnectionStart />
      <ReverseProxy status={status} onStatus={apply} />
      <LinkServerDialog
        open={open === "signIn"}
        onOpenChange={(next) => setOpen(next ? "signIn" : null)}
        onLinked={apply}
        relogin={status.serverUrl ? { serverUrl: status.serverUrl } : undefined}
      />
      {open === "unlink" && (
        <UnlinkView
          status={status}
          onStatus={apply}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
