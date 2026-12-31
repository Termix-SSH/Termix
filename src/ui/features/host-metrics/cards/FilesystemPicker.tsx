import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/dropdown-menu";
import { type DiskFilesystem } from "../../../../types/host-metrics/metrics.js";
import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
export function FilesystemPicker({
  filesystems,
  value,
  onChange,
  align = "end",
  className,
}: {
  filesystems: DiskFilesystem[];
  value: string | null;
  onChange: (mount: string) => void;
  align?: "start" | "end";
  className?: string;
}) {
  const { t } = useTranslation();

  if (filesystems.length <= 1) return null;

  const selected = filesystems.find((fs) => fs.mount === value);
  const shown = selected?.label || selected?.mount || value || "-";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          `flex max-w-form-label items-center gap-1 rounded-control px-2 py-0 text-small font-strong text-fg-dim hover:text-fg ${kit.lineBox}`,
          className,
        )}
        title={t("hostMetrics.selectFilesystem")}
        aria-label={`${t("hostMetrics.selectFilesystem")}: ${shown}`}
      >
        <span className="truncate">{shown}</span>
        <ChevronDownIcon className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="w-auto min-w-list max-w-picker"
      >
        {filesystems.map((fs) => (
          <DropdownMenuItem
            key={fs.mount}
            onSelect={() => onChange(fs.mount)}
            title={fs.mount}
            className="gap-3"
          >
            <CheckIcon
              className={cn(
                "size-3 shrink-0",
                fs.mount === value ? "opacity-100" : "opacity-0",
              )}
            />
            <span className="min-w-0 flex-1 truncate font-strong">
              {fs.label || fs.mount}
            </span>
            {fs.label && (
              <span className="max-w-compact-list truncate font-mono text-small text-fg-dim">
                {fs.mount}
              </span>
            )}
            <span className="ms-auto flex shrink-0 gap-2 whitespace-nowrap text-small tabular-nums text-fg-dim">
              <span>
                {fs.usedHuman && fs.totalHuman
                  ? `${fs.usedHuman}/${fs.totalHuman}`
                  : "N/A"}
              </span>
              {fs.percent != null && <span>{fs.percent}%</span>}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
