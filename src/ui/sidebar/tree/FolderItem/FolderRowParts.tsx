import { useTranslation } from "@/app-api";
import { CheckboxMark } from "@/components/checkbox";
import { FolderIconEl } from "@/components/folder-style";
import { FilterIcon, LockIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/tooltip";
import { useEndSide } from "@/i18n/direction";
import { folderColor } from "@/theme/tag-colors";
import type { HostFolder } from "@/types/ui-types";

export function FolderSelectBox({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      // The row says whether it is selected, and Space picks it.
      aria-hidden
      title={checked ? t("hosts.deselectFolder") : t("hosts.selectFolder")}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className="flex shrink-0"
    >
      <CheckboxMark checked={checked} />
    </div>
  );
}

export function FolderMark({
  folder,
  smart,
}: {
  folder: HostFolder;
  smart: boolean;
}) {
  if (smart) return <FilterIcon className="size-4 shrink-0 text-accent" />;
  return (
    <FolderIconEl
      icon={folder.icon ?? "folder"}
      className={`size-4 shrink-0 ${folder.color ? "" : "text-accent"}`}
      style={folder.color ? { color: folderColor(folder.color) } : undefined}
    />
  );
}

export function ManagedFolderMark({ pluginName }: { pluginName: string }) {
  const { t } = useTranslation();
  const endSide = useEndSide();
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span data-testid="folder-managed-marker" className="shrink-0">
            <LockIcon className="size-3 text-fg-dim" />
          </span>
        </TooltipTrigger>
        <TooltipContent side={endSide}>
          {t("hosts.managedTooltip", { plugin: pluginName })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The online and total pill. The row's label says the same in words. */
export function FolderCount({
  online,
  total,
}: {
  online: number;
  total: number;
}) {
  return (
    <span
      aria-hidden
      className={`flex items-center gap-1 rounded-pill text-small tabular-nums shrink-0 ms-1 px-1 py-0 ${kit.hoverFill}`}
    >
      <span dir="ltr" className="flex items-center gap-1">
        {online > 0 && <span className="text-fg font-strong">{online}</span>}
        <span className="text-fg-dim">/{total}</span>
      </span>
    </span>
  );
}

export function FolderName({
  name,
  breadcrumb,
}: {
  name: string;
  breadcrumb: string | null;
}) {
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-1">
      {/* The parent path gives up its room first, never the folder's name. */}
      {breadcrumb && (
        <span className="min-w-0 truncate text-small text-fg-dim">
          {breadcrumb} /
        </span>
      )}
      <span className="max-w-full shrink-0 truncate text-normal font-strong text-fg">
        {name}
      </span>
    </span>
  );
}
