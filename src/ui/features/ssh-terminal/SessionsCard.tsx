import { formatDateTime } from "@/lib/format";
import { TerminalIcon } from "@/components/icons";
import { useTranslation, type DashboardCardProps } from "@/app-api";
import { ListBadge, ListRow } from "@/components/list";
import { LiveSessionsCard } from "@/dashboard/LiveSessionsCard";

interface LiveRow {
  id: string;
  hostId: number;
  hostName: string;
  connected: boolean;
  createdAt: number;
  tmuxSessionName: string | null;
  agent?: boolean;
}

/** Dashboard card: the terminal sessions open on the server for this user. */
export function SessionsCard({ isVisible }: DashboardCardProps) {
  const { t } = useTranslation();
  return (
    <LiveSessionsCard<LiveRow>
      path="/sessions"
      isVisible={isVisible}
      loadingLabel={t("card.loading")}
      emptyLabel={t("card.empty")}
    >
      {(row, host, tabs) => (
        <ListRow
          key={row.id}
          tone={row.connected ? "success" : "warning"}
          icon={<TerminalIcon />}
          title={host?.name || row.hostName}
          badges={
            <>
              {row.agent && (
                <ListBadge tone="brand">{t("card.agent")}</ListBadge>
              )}
              <ListBadge tone={row.connected ? "success" : "warning"}>
                {row.connected ? t("card.connected") : t("card.detached")}
              </ListBadge>
            </>
          }
          detail={
            row.tmuxSessionName
              ? t("card.tmux", { name: row.tmuxSessionName })
              : formatDateTime(row.createdAt)
          }
          onSelect={() =>
            host &&
            tabs.openTab(
              host,
              "terminal",
              // A session a model opened has no tab yet: watch that one.
              row.agent
                ? { forceNewTab: true, data: { attachSessionId: row.id } }
                : undefined,
            )
          }
        />
      )}
    </LiveSessionsCard>
  );
}
