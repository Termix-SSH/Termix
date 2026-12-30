import { useTranslation } from "react-i18next";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ServerIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ImportHostsButton } from "../ImportHostsButton";

/** What the Hosts table shows with no rows. */
export function HostsEmpty({
  loading,
  searched,
  attention,
  onAdd,
}: {
  loading: boolean;
  searched: boolean;
  /** Only hosts that need something are asked for. */
  attention: boolean;
  /** Left out when hosts cannot be added by hand. */
  onAdd?: () => void;
}) {
  const { t } = useTranslation();
  if (loading) return <LoadingState />;
  const filtered = searched || attention;
  const filteredHint = attention ? t("hostsPage.only.hint") : undefined;
  return (
    <EmptyState
      icon={ServerIcon}
      title={t(filtered ? "hostsPage.noMatch" : "hostsPage.empty")}
      hint={filtered ? filteredHint : t("hostsPage.emptyHint")}
      action={
        !filtered &&
        onAdd && (
          <div className="flex flex-wrap justify-center gap-2">
            <AddButton label={t("hosts.addHost")} onClick={onAdd} />
            <ImportHostsButton />
          </div>
        )
      }
    />
  );
}
