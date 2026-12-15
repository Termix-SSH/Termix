import { useTranslation } from "@/app-api";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  CheckIcon as Check,
  ChevronDownIcon as ChevronDown,
} from "@/components/icons";
import { ProgressBar } from "@/components/spinner";
import { type DiskFilesystem } from "./disk-info";

export function StorageMeter({
  storage,
  filesystems,
  selectedMount,
  onSelectMount,
}: {
  storage: { percent: number; usedHuman: string; totalHuman: string };
  filesystems: DiskFilesystem[];
  selectedMount: string | null;
  onSelectMount: (mount: string) => void;
}) {
  const { t } = useTranslation();
  const hasPicker = filesystems.length > 1;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-small text-muted-foreground">
        {hasPicker ? (
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 items-center gap-1 hover:text-foreground">
              <span className="truncate">
                {selectedMount ?? t("fileManager.disk")}
              </span>
              <ChevronDown className="size-3 shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-auto min-w-menu max-w-full"
            >
              {filesystems.map((fs) => (
                <DropdownMenuItem
                  key={fs.mount}
                  onSelect={() => onSelectMount(fs.mount)}
                  className="gap-3"
                >
                  <Check
                    className={cn(
                      "size-3 shrink-0",
                      fs.mount === selectedMount ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate font-strong">
                    {fs.mount}
                  </span>
                  <span className="ml-auto flex shrink-0 gap-2 whitespace-nowrap text-small tabular-nums text-muted-foreground">
                    <span>
                      {fs.usedHuman && fs.totalHuman
                        ? `${fs.usedHuman}/${fs.totalHuman}`
                        : t("fileManager.notAvailable")}
                    </span>
                    {fs.percent != null && <span>{fs.percent}%</span>}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className="truncate">
            {selectedMount ?? t("fileManager.disk")}
          </span>
        )}
        <span className="shrink-0 text-accent-brand">
          {storage.percent}% {t("fileManager.used")}
        </span>
      </div>
      <ProgressBar value={storage.percent} label={t("fileManager.used")} />
      <span className="text-small text-fg-dim">
        {storage.usedHuman} {t("fileManager.of")} {storage.totalHuman}{" "}
        {t("fileManager.used").toLowerCase()}
      </span>
    </div>
  );
}
