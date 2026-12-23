import * as React from "react";
import { useTranslation } from "react-i18next";
import { getDiskSpace, type DiskSpace } from "@/api/disk-space-api";
import { Badge } from "@/components/badge";
import { formatBytes } from "@/lib/format";
import "@/i18n/parts/disk-space";

/** Shown only while the server's data disk is nearly full. */
export function DiskSpaceLine() {
  const { t } = useTranslation();
  const [space, setSpace] = React.useState<DiskSpace | null>(null);
  React.useEffect(() => {
    getDiskSpace()
      .then(setSpace)
      .catch(() => {});
  }, []);
  if (!space || space.level === "ok" || space.freeBytes === null) return null;
  const full = space.level === "full";
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 text-normal text-fg-dim"
    >
      <Badge variant={full ? "error" : "warn"}>
        {t(full ? "diskSpace.full" : "diskSpace.low")}
      </Badge>
      {t("diskSpace.free", {
        free: formatBytes(space.freeBytes),
        total: formatBytes(space.totalBytes ?? 0),
      })}
    </div>
  );
}
