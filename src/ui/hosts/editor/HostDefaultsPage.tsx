import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TabProps } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { LoadingState } from "@/components/loading-state";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/button";
import {
  getFolderDefaultsId,
  type HostDefaultsTarget,
} from "@/api/host-defaults-api";
import { usePermissions } from "@/hooks/use-permissions";
import {
  MANAGE_REQUEST_EVENT,
  takeManageRequest,
} from "@/manage/manage-requests";
import { useShellController } from "@/shell/controller/shell-context";
import { defaultsRows, type DefaultsRow } from "./defaults-rows";
import { Choice } from "./fields";
import { HostEditView } from "./HostEditView";
import { useUnsavedGuard } from "@/hosts/editor/use-unsaved-guard";

function takeRowKey(): string | null {
  const request = takeManageRequest<"defaults" | "browse">(
    (item) =>
      item.kind === "defaults" ||
      (item.kind === "browse" && item.mode === "defaults"),
  );
  if (request?.kind !== "defaults") return null;
  return request.level === "folder"
    ? `folder:${request.folderName ?? ""}`
    : request.level;
}

function description(row: DefaultsRow, t: (key: string) => string) {
  return row.level === "admin"
    ? t("hostDefaults.descriptionAdmin")
    : row.level === "user"
      ? t("hostDefaults.descriptionUser")
      : t("hostDefaults.descriptionFolder");
}

/**
 * Host defaults: values every host follows unless it sets its own, for the
 * whole server, for one user, or for a folder.
 */
export function HostDefaultsPage({ tab }: TabProps) {
  const { t } = useTranslation();
  const { hosts } = useShellController();
  const { has } = usePermissions();
  const rows = defaultsRows(hosts.list, has("admin.settings.manage"), t);
  const [rowKey, setRowKey] = useState(() => takeRowKey() ?? "user");
  const [target, setTarget] = useState<HostDefaultsTarget | null>(null);
  const [round, setRound] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { setDirty, ask } = useUnsavedGuard(tab.id);
  const row = rows.find((item) => item.key === rowKey) ?? rows[0];

  useEffect(() => {
    const onRequest = () => {
      const key = takeRowKey();
      if (key) void ask().then((ok) => ok && setRowKey(key));
    };
    window.addEventListener(MANAGE_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(MANAGE_REQUEST_EVENT, onRequest);
  }, [ask]);

  useEffect(() => {
    let cancelled = false;
    setTarget(null);
    setFailed(false);
    if (!row) return;
    if (row.level !== "folder") {
      setTarget({ level: row.level });
      return;
    }
    void getFolderDefaultsId(row.folderName ?? "")
      .then((folderId) => {
        if (!cancelled) setTarget({ level: "folder", folderId });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another row or a retry loads again
  }, [row?.key, attempt]);

  if (!row || (!target && !failed)) return <LoadingState />;
  const picker = (
    <div className="flex flex-col gap-2">
      <FormRow label={t("hostEditor.defaultsFor")}>
        <Choice
          label={t("hostEditor.defaultsFor")}
          value={row.key}
          onChange={(key) =>
            void ask().then((ok) => {
              if (!ok) return;
              setDirty(false);
              setRowKey(key);
            })
          }
          options={rows.map((item) => ({
            value: item.key,
            label: item.label,
          }))}
        />
      </FormRow>
      <p className="text-normal text-fg-dim">{description(row, t)}</p>
    </div>
  );
  if (!target) {
    return (
      <div className="p-4">
        {picker}
        <EmptyState
          title={t("hostDefaults.loadFailed")}
          action={
            <Button onClick={() => setAttempt((n) => n + 1)}>
              {t("hosts.retry")}
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <HostEditView
      key={`${row.key}:${round}`}
      host={null}
      hosts={hosts.list}
      defaultsTarget={target}
      onDirtyChange={setDirty}
      onSaved={() => setDirty(false)}
      onCancel={() => {
        setDirty(false);
        setRound((n) => n + 1);
      }}
      banner={picker}
    />
  );
}
