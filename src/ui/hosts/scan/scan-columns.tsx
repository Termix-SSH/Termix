import { StatusDot } from "@/components/status";
import type { TableColumn } from "@/components/table";
import type { ScanRow, ScanRun } from "@/types/host-scan";

type T = (key: string, params?: Record<string, unknown>) => string;

const protocols = (row: ScanRow) =>
  row.ports
    .map((port) =>
      port.protocol
        ? `${port.protocol.toUpperCase()} ${port.port}`
        : String(port.port),
    )
    .join(", ");

const banners = (row: ScanRow) =>
  row.ports
    .map((port) => port.banner)
    .filter(Boolean)
    .join(", ");

export function scanColumns(t: T): TableColumn<ScanRow>[] {
  return [
    {
      id: "address",
      header: t("networkScanForm.address"),
      width: 140,
      sortValue: (row) => row.address,
      cell: (row) => <span className="font-mono">{row.address}</span>,
    },
    {
      id: "name",
      header: t("networkScanForm.name"),
      width: 180,
      sortValue: (row) => row.name,
      title: (row) => row.name ?? "",
      cell: (row) => row.name ?? "-",
    },
    {
      id: "protocols",
      header: t("networkScanForm.protocols"),
      width: 220,
      sortValue: protocols,
      title: protocols,
      cell: protocols,
    },
    {
      id: "banner",
      header: t("networkScanForm.banner"),
      minWidth: 140,
      sortValue: banners,
      title: banners,
      cell: (row) => banners(row) || "-",
    },
    {
      id: "saved",
      header: t("networkScanForm.saved"),
      width: 160,
      sortValue: (row) => row.saved?.name,
      title: (row) => row.saved?.name ?? "",
      cell: (row) =>
        row.saved ? (
          <span className="flex min-w-0 items-center gap-2">
            <StatusDot tone="ok" />
            <span className="min-w-0 truncate">{row.saved.name}</span>
          </span>
        ) : (
          t("networkScanForm.new")
        ),
    },
  ];
}

/** The line under the form: how far the scan is, or what it found. */
export function scanStatus(run: ScanRun | null, t: T): string {
  if (!run || run.state === "failed") return "";
  const count = (run.rows ?? []).length;
  if (run.state !== "running")
    return t(
      run.state === "stopped"
        ? "networkScanForm.stopped"
        : "networkScanForm.finished",
      { count },
    );
  const percent = run.total ? Math.floor((run.done / run.total) * 100) : 0;
  return t("networkScanForm.scanning", { percent, count });
}
