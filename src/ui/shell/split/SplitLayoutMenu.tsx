import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ColumnsIcon, RowsIcon, SidebarExpandIcon } from "@/components/icons";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import type { LayoutNode } from "@/types/ui-types";
import {
  buildPreset,
  SPLIT_PRESETS,
  type SplitPresetId,
} from "./split-presets";
import { MAX_PANES, type PaneEdge } from "./split-tree";
import { paneNavHotkeyLabel } from "@/lib/pane-nav-hotkey";

import { kit } from "@/components/kit-looks";
function NodeThumb({ node }: { node: LayoutNode }) {
  if (node.kind === "pane") {
    return <div className={`size-full ${kit.thumbBox}`} />;
  }
  return (
    <div
      className={`flex size-full gap-1 ${node.direction === "row" ? "flex-row" : "flex-col"}`}
    >
      {node.children.map((child, index) => (
        <div
          key={child.id}
          className="min-w-0 min-h-0"
          style={{ flex: `${node.sizes[index]} 1 0px` }}
        >
          <NodeThumb node={child} />
        </div>
      ))}
    </div>
  );
}

/** A small drawing of a preset's panes. */
function PresetThumb({ id }: { id: SplitPresetId }) {
  const node = useMemo(() => buildPreset(id), [id]);
  return <NodeThumb node={node} />;
}

/**
 * The tab bar's split button: split the active tab right or down, or lay it
 * out as one of the presets.
 */
export function SplitLayoutMenu({
  activeIsSplit,
  canAddPane,
  onSplit,
  onPreset,
}: {
  activeIsSplit: boolean;
  canAddPane: boolean;
  onSplit: (edge: Extract<PaneEdge, "right" | "bottom">) => void;
  onPreset: (id: SplitPresetId) => void;
}) {
  const { t } = useTranslation();
  const fullTitle = canAddPane
    ? undefined
    : t("splitScreen.maxPanes", { count: MAX_PANES });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`h-full w-touch rounded-none ${activeIsSplit ? "text-accent" : "text-fg-dim hover:text-fg"}`}
          title={t("splitScreen.title")}
          aria-label={t("splitScreen.title")}
        >
          <SidebarExpandIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={1}
        className={`w-sidebar [clip-path:inset(0px_-4px_-4px_-4px)] p-1 ${kit.noLineTop}`}
      >
        <DropdownMenuItem
          disabled={!canAddPane}
          title={fullTitle}
          onSelect={() => onSplit("right")}
        >
          <ColumnsIcon className="size-icon" />
          {t("splitScreen.splitRight")}
          <DropdownMenuShortcut>Ctrl+Shift+\</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canAddPane}
          title={fullTitle}
          onSelect={() => onSplit("bottom")}
        >
          <RowsIcon className="size-icon" />
          {t("splitScreen.splitDown")}
          <DropdownMenuShortcut>Ctrl+Shift+-</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-small font-strong text-fg-dim">
          {activeIsSplit
            ? t("splitScreen.applyLayout")
            : t("splitScreen.layouts")}
        </DropdownMenuLabel>
        <div className="grid grid-cols-4 gap-1 p-1">
          {SPLIT_PRESETS.map((preset) => (
            <DropdownMenuItem
              key={preset.id}
              className="flex h-touch items-center justify-center p-1 text-fg-dim focus:text-accent"
              title={t(preset.titleKey)}
              aria-label={t(preset.titleKey)}
              onSelect={() => onPreset(preset.id)}
            >
              <div className="h-control w-touch">
                <PresetThumb id={preset.id} />
              </div>
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-small font-strong text-fg-dim">
          {t("splitScreen.shortcuts")}
        </DropdownMenuLabel>
        <div className="flex flex-col gap-1 px-2 pb-1 text-small text-fg-dim">
          <div className="flex items-center justify-between gap-2">
            <span>{t("splitScreen.shortcutNavigate")}</span>
            <kbd className="font-mono text-small">{paneNavHotkeyLabel()}</kbd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>{t("splitScreen.zoom")}</span>
            <kbd className="font-mono text-small">Ctrl+Shift+Enter</kbd>
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
