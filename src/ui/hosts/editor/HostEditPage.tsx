import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { TabProps } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-scope";
import { EmptyState } from "@/components/empty-state";
import { ServerIcon } from "@/components/icons";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { registerTabCloseGuard } from "@/shell/tab-close-guards";
import { requestManage } from "@/manage/manage-requests";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { HostEditView } from "./HostEditView";

/** Asks before unsaved changes go away with the tab. */
export function useUnsavedGuard(tabId: string) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const dirty = useRef(false);
  const ask = useCallback(
    async (showConfirm = confirm) => {
      if (!dirty.current) return true;
      return showConfirm({
        title: t("common.unsavedChanges"),
        description: t("hosts.unsavedChangesDescription"),
        confirmLabel: t("hosts.discardChanges"),
        cancelLabel: t("hosts.keepEditing"),
      });
    },
    [confirm, t],
  );
  useEffect(
    () => registerTabCloseGuard(tabId, ask, () => dirty.current),
    [tabId, ask],
  );
  const setDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  return { setDirty, ask };
}

/** Edit host, in the host's own tab. */
export function HostEditPage({ tab, host: tabHost }: TabProps) {
  const { t } = useTranslation();
  const { hosts, tabs } = useShellController();
  const host = hosts.list.find((item) => item.id === String(tabHost?.id));
  const { setDirty } = useUnsavedGuard(tab.id);
  const group =
    typeof tab.data?.group === "string" ? tab.data.group : undefined;
  if (!host) {
    return <EmptyState icon={ServerIcon} title={t("hostEditor.hostGone")} />;
  }
  return (
    <HostEditView
      key={host.id}
      host={host}
      hosts={hosts.list}
      initialGroup={group}
      canConnect
      onDirtyChange={setDirty}
      onSaved={(saved, connect) => {
        setDirty(false);
        if (connect && saved)
          tabs.connectHost(sshHostToHost({ ...saved, status: host.status }));
      }}
      // The tab's close guard asks about unsaved changes.
      onCancel={() => void tabs.close(tab.id)}
      cancelAsks={false}
      onEditCredential={(credentialId) =>
        requestManage({
          kind: "credential",
          credentialId,
          forHostId: host.id,
        })
      }
    />
  );
}
