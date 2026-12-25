import { useState } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  DownloadIcon,
  GraphIcon,
  KebabHorizontalIcon,
} from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import type { HistoryMetric } from "../../../../types/host-metrics/series.js";
import { useHostMetricsApi } from "../host-metrics-api";

const CompareView = lazyPart(() =>
  import("./CompareView").then((m) => m.CompareView),
);
const ExportView = lazyPart(() =>
  import("./ExportView").then((m) => m.ExportView),
);

/** The menu of a history chart: compare it with other hosts, or save it. */
export function ChartMenu({
  hostId,
  metric,
}: {
  hostId: number | null;
  metric: HistoryMetric;
}) {
  const { t } = useTranslation();
  const api = useHostMetricsApi();
  const [view, setView] = useState<"compare" | "export" | null>(null);
  if (hostId == null) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" label={t("hostMetrics.compare.menu")}>
            <KebabHorizontalIcon />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setView("compare")}>
            <GraphIcon />
            {t("hostMetrics.compare.action")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setView("export")}>
            <DownloadIcon />
            {t("hostMetrics.exportCsv.action")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {view === "compare" && (
        <CompareView
          api={api}
          initialHosts={[hostId]}
          initialMetric={metric}
          onClose={() => setView(null)}
        />
      )}
      {view === "export" && (
        <ExportView api={api} hostId={hostId} onClose={() => setView(null)} />
      )}
    </>
  );
}
