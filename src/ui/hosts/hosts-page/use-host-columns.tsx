import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TableColumn } from "@/components/table";
import { ServerIcon } from "@/components/icons";
import { hostHasMetrics } from "@/features/host-metrics/host-filter";
import { usePermissions } from "@/hooks/use-permissions";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import type { Host } from "@/types/ui-types";
import { formatPercent } from "../../../types/host-status/history.js";
import { CustomFieldValue } from "../CustomFieldValue";
import {
  address,
  customFieldNames,
  fieldValue,
  nameOf,
  statSort,
  tags,
} from "../host-columns";
import { CarefulMark } from "@/components/careful-mark";
import { useHasHostUptime, useHostUptime } from "../host-uptime";
import { NameCell, RowStatsSlot, StatusStatCell } from "./HostCells";
import type { ViewSettings } from "./use-view-settings";

const STATS = ["cpu", "memory", "disk", "uptime"] as const;
const STAT_WIDTHS = { cpu: 72, memory: 88, disk: 72, uptime: 108 };

/**
 * The Hosts table's columns. `visible` holds the rows on screen, the only
 * ones whose stats are asked for.
 */
export function useHostColumns({
  hosts,
  view,
  mobile,
  isVisible,
  visible,
}: {
  hosts: Host[];
  view: ViewSettings;
  mobile: boolean;
  isVisible: boolean;
  visible: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  const { has } = usePermissions();
  const fieldNames = useMemo(() => customFieldNames(hosts), [hosts]);
  const hasUptime = useHasHostUptime();
  const uptime = useHostUptime(
    view.showOnline && !mobile && isVisible
      ? [...visible].sort().join(",")
      : "",
  );
  const folder = (host: Host) => host.folder || t("hostsPage.noFolder");
  const onScreen = (host: Host) => isVisible && visible.has(host.id);

  const nameColumn: TableColumn<Host> = {
    id: "name",
    header: t("hostsPage.name"),
    fill: true,
    minWidth: 160,
    sortValue: nameOf,
    cell: (h) => (
      <div className="flex min-w-0 items-center gap-2">
        <HostLeadingIcon
          host={h}
          fallback={<ServerIcon className="size-icon shrink-0" />}
        />
        <NameCell host={h}>
          {nameOf(h)}
          {mobile && (
            <div className="flex min-w-0 gap-2 text-small text-fg-dim">
              <span className="min-w-0 truncate font-mono">{address(h)}</span>
              {h.folder && <span className="shrink-0">{h.folder}</span>}
            </div>
          )}
        </NameCell>
        <CarefulMark host={h} />
      </div>
    ),
  };
  // Every column but the name can be hidden.
  const optional: TableColumn<Host>[] = [
    {
      id: "address",
      header: t("hostsPage.address"),
      width: 160,
      sortValue: address,
      cell: address,
      mono: true,
    },
    {
      id: "folder",
      header: t("hostsPage.folder"),
      width: 96,
      sortValue: folder,
      cell: folder,
    },
    {
      id: "tags",
      header: t("hostsPage.tags"),
      width: 88,
      sortValue: tags,
      cell: tags,
    },
    ...STATS.map((field) => ({
      id: field,
      header: t("hostsPage." + field),
      width: STAT_WIDTHS[field],
      sortValue: (host: Host) => statSort(host, field),
      cell: (host: Host) => (
        <StatusStatCell
          host={host}
          field={field}
          stats={
            onScreen(host) && hostHasMetrics(host) && has("host-metrics.use")
          }
        />
      ),
    })),
    {
      id: "stats",
      header: t("hostsPage.stats"),
      width: 106,
      cell: (h) => onScreen(h) && <RowStatsSlot host={h} />,
    },
  ];
  const onlineColumn: TableColumn<Host> = {
    id: "online",
    header: t("hostsPage.online30"),
    width: 150,
    sortValue: (h) => uptime[h.id] ?? -1,
    cell: (h) => formatPercent(uptime[h.id] ?? null),
  };
  const fieldColumns: TableColumn<Host>[] = fieldNames
    .filter((name) => view.fields.includes(name.toLowerCase()))
    .map((name) => ({
      id: `field:${name.toLowerCase()}`,
      header: name,
      width: 120,
      sortValue: (host: Host) => fieldValue(host, name),
      cell: (host: Host) => <CustomFieldValue value={fieldValue(host, name)} />,
    }));

  const shown = [nameColumn, ...optional].filter((c) => !view.hidden.has(c.id));
  if (view.showOnline && hasUptime)
    shown.splice(shown.length - 1, 0, onlineColumn);

  return {
    columns: mobile ? [nameColumn] : [...shown, ...fieldColumns],
    optional,
    fieldNames,
    onlineHeader: hasUptime ? onlineColumn.header : null,
    folder,
  };
}
