import { useTranslation } from "@/app-api";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import { SplitViewIcon } from "@/components/icons";
import {
  openInSplit,
  useSplitTargets,
  type SplitOpenTarget,
} from "@/shell/split/split-targets";
import { MAX_PANES } from "@/shell/split/split-tree";

type Split = ReturnType<typeof useSplitTargets>["splits"][number];

function SplitPanes({
  split,
  openAt,
}: {
  split: Split;
  openAt: (target: SplitOpenTarget) => void;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="truncate text-small font-strong text-fg-dim">
        {split.label}
      </DropdownMenuLabel>
      {split.panes.map((pane) => (
        <DropdownMenuItem
          key={pane.id}
          onClick={(e) => {
            e.stopPropagation();
            openAt({ kind: "pane", splitTabId: split.id, paneId: pane.id });
          }}
        >
          <span className="truncate">
            {pane.label
              ? t("splitScreen.paneItem", {
                  index: pane.index,
                  label: pane.label,
                })
              : t("splitScreen.paneEmptyItem", { index: pane.index })}
          </span>
        </DropdownMenuItem>
      ))}
      <DropdownMenuItem
        disabled={split.full}
        title={
          split.full
            ? t("splitScreen.maxPanes", { count: MAX_PANES })
            : undefined
        }
        onClick={(e) => {
          e.stopPropagation();
          openAt({ kind: "newPane", splitTabId: split.id });
        }}
      >
        {t("splitScreen.newPaneRight")}
      </DropdownMenuItem>
    </div>
  );
}

/** Opens the host's default tool in a split view. */
export function HostSplitMenu({ open }: { open: () => void }) {
  const { t } = useTranslation();
  const targets = useSplitTargets();
  if (!targets.canStartSplit && targets.splits.length === 0) return null;
  const openAt = (target: SplitOpenTarget) => openInSplit(target, open);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <SplitViewIcon className="size-icon me-2" />
        {t("splitScreen.openInSplit")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-w-side-list">
        {targets.canStartSplit && (
          <DropdownMenuItem
            onClick={(e) => {
              e.stopPropagation();
              openAt({ kind: "newSplit" });
            }}
          >
            {t("splitScreen.openInNewSplit")}
          </DropdownMenuItem>
        )}
        {targets.splits.map((split) => (
          <SplitPanes key={split.id} split={split} openAt={openAt} />
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
