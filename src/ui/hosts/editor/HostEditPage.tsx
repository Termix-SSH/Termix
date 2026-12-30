import { useTranslation } from "react-i18next";
import type { TabProps } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { ServerIcon } from "@/components/icons";
import { useShell } from "@/shell/controller/shell-context";
import { requestManage } from "@/manage/manage-requests";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { HostEditView } from "./HostEditView";
import { useUnsavedGuard } from "@/hosts/editor/use-unsaved-guard";

/** Edit host, in the host's own tab. */
export function HostEditPage({ tab, host: tabHost }: TabProps) {
  const { t } = useTranslation();
  const hosts = useShell((shell) => shell.hosts);
  const tabs = useShell((shell) => ({
    close: shell.tabs.close,
    connectHost: shell.tabs.connectHost,
  }));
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
          tabs.connectHost(
            sshHostToHost({ ...saved, status: host.status ?? "unknown" }),
            undefined,
            { retry: true },
          );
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
