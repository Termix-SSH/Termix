import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TabProps } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-scope";
import { EmptyState } from "@/components/empty-state";
import { ServerIcon } from "@/components/icons";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { registerTabCloseGuard } from "@/shell/tab-close-guards";
import { requestManage } from "@/manage/manage-requests";
import { HostEditView } from "./HostEditView";

/** Asks before unsaved changes go away with the tab. */
export function useUnsavedGuard(tabId: string) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const dirty = useRef(false);
  const ask = useCallback(async () => {
    if (!dirty.current) return true;
    return confirm({
      title: t("common.unsavedChanges"),
      description: t("hosts.unsavedChangesDescription"),
      confirmLabel: t("hosts.discardChanges"),
      cancelLabel: t("hosts.keepEditing"),
    });
  }, [confirm, t]);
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
  const { hosts } = useShellController();
  const host = hosts.list.find((item) => item.id === String(tabHost?.id));
  const { setDirty } = useUnsavedGuard(tab.id);
  // Bumped to start the form over after a discard.
  const [round, setRound] = useState(0);
  const group =
    typeof tab.data?.group === "string" ? tab.data.group : undefined;
  if (!host) {
    return <EmptyState icon={ServerIcon} title={t("hostEditor.hostGone")} />;
  }
  return (
    <HostEditView
      key={`${host.id}:${round}`}
      host={host}
      hosts={hosts.list}
      initialGroup={group}
      onDirtyChange={setDirty}
      onSaved={() => setDirty(false)}
      onDiscard={() => {
        setDirty(false);
        setRound((n) => n + 1);
      }}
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
