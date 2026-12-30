import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { resetRecentActivity } from "@/api/dashboard-api";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import { useConfirm } from "@/components/surface/surface-hooks";
import { CORE_CARDS } from "@/dashboard/core-card-ids";
import { getRegisteredDashboardCard } from "@/registry/dashboard-cards-registry";
import { DashboardCardBody } from "./DashboardCardBody";
import { HostsCardMenu } from "./hosts-card-menu";

type TileProps = React.ComponentProps<typeof DashboardCardBody> & {
  /** The card's own name, shown when it draws a box with a title. */
  title: string;
};

/** The buttons in the header of one of the dashboard's own cards. */
function CardActions({ card, data, setConfig }: TileProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();

  const clearActivity = async () => {
    const ok = await confirm({
      title: t("dashboardTab.clearActivityConfirm"),
      confirmLabel: t("dashboardTab.clear"),
    });
    if (!ok) return;
    try {
      await resetRecentActivity();
      data.setActivity([]);
    } catch {
      toast.error(t("dashboardTab.clearFailed"));
    }
  };

  if (card.id === "hosts")
    return (
      <HostsCardMenu
        card={card}
        onConfig={(config) => setConfig(card.key, config)}
      />
    );
  return (
    <Button variant="ghost" onClick={() => void clearActivity()}>
      {t("dashboardTab.clear")}
    </Button>
  );
}

/** One card of the dashboard: its box, header and contents. */
export function DashboardTile(props: TileProps) {
  const { card, title, data, editMode } = props;
  const { t } = useTranslation();
  const registered = getRegisteredDashboardCard(card.id);
  // A card that draws its own header still gets the box, never a title.
  const bare =
    !editMode &&
    !CORE_CARDS.includes(card.id) &&
    registered?.frame !== "framed";
  const hasActions =
    !editMode &&
    (card.id === "hosts" ||
      (card.id === "recent_activity" && data.activity.length > 0));
  return (
    <Card
      className="h-full"
      flush
      title={
        bare
          ? undefined
          : // The picker beside it already says which hosts show.
            (card.title ??
            (card.id === "hosts" && !editMode ? t("nav.hosts") : title))
      }
      actions={hasActions ? <CardActions {...props} /> : undefined}
      loading={
        card.id === "recent_activity"
          ? !data.loaded.activity
          : card.id === "fleet"
            ? !data.loaded.fleet || !data.loaded.hosts
            : card.id === "hosts" && !data.loaded.hosts
      }
    >
      <DashboardCardBody {...props} />
    </Card>
  );
}
