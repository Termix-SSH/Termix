import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ColumnsIcon, RowsIcon, SplitViewIcon } from "@/components/icons";
import { IconButton } from "@/components/button";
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
import { SPLIT_DOWN_KEYS, SPLIT_RIGHT_KEYS, ZOOM_KEYS } from "./split-keys";
import { paneNavHotkeyLabel } from "@/lib/pane-nav-hotkey";
import { menuLabelClass } from "@/components/menu-styles";

import { kit } from "@/components/kit-looks";
const THUMB_W = 44;
const THUMB_H = 28;
const THUMB_GAP = 3;

interface ThumbRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The pane boxes of a layout, laid out in a THUMB_W by THUMB_H box. */
function thumbRects(node: LayoutNode, box: ThumbRect): ThumbRect[] {
  if (node.kind === "pane") return [box];
  const row = node.direction === "row";
  const room = (row ? box.w : box.h) - THUMB_GAP * (node.children.length - 1);
  const total = node.sizes.reduce((sum, size) => sum + size, 0) || 1;
  let at = row ? box.x : box.y;
  return node.children.flatMap((child, index) => {
    const length = (room * node.sizes[index]) / total;
    const part = row
      ? { x: at, y: box.y, w: length, h: box.h }
      : { x: box.x, y: at, w: box.w, h: length };
    at += length + THUMB_GAP;
    return thumbRects(child, part);
  });
}

/** A small drawing of a preset's panes, drawn like an icon. */
function PresetThumb({ id }: { id: SplitPresetId }) {
  const rects = useMemo(
    () => thumbRects(buildPreset(id), { x: 0, y: 0, w: THUMB_W, h: THUMB_H }),
    [id],
  );
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${THUMB_W} ${THUMB_H}`}
      className="size-full"
      fill="none"
      stroke="currentColor"
    >
      {rects.map((rect, index) => (
        <rect
          key={index}
          x={rect.x + 0.5}
          y={rect.y + 0.5}
          width={Math.max(rect.w - 1, 1)}
          height={Math.max(rect.h - 1, 1)}
          rx={1.5}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

/** A shortcut the menu lists, lined up with the items above it. */
function ShortcutRow({ label, children }: { label: string; children: string }) {
  return (
    <div className={`${menuLabelClass} gap-2`}>
      <span className="truncate">{label}</span>
      <DropdownMenuShortcut>{children}</DropdownMenuShortcut>
    </div>
  );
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
  defaultOpen = false,
}: {
  activeIsSplit: boolean;
  canAddPane: boolean;
  onSplit: (edge: Extract<PaneEdge, "right" | "bottom">) => void;
  onPreset: (id: SplitPresetId) => void;
  /** Starts open and leaves the page usable, for the gallery. */
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const fullTitle = canAddPane
    ? undefined
    : t("splitScreen.maxPanes", { count: MAX_PANES });
  return (
    <DropdownMenu defaultOpen={defaultOpen} modal={!defaultOpen}>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={t("splitScreen.title")}
          className={activeIsSplit ? "text-link hover:text-link" : undefined}
        >
          <SplitViewIcon />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-auto min-w-sidebar max-w-side-list"
      >
        <DropdownMenuItem
          disabled={!canAddPane}
          title={fullTitle}
          onSelect={() => onSplit("right")}
        >
          <ColumnsIcon />
          {t("splitScreen.splitRight")}
          <DropdownMenuShortcut>{SPLIT_RIGHT_KEYS}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canAddPane}
          title={fullTitle}
          onSelect={() => onSplit("bottom")}
        >
          <RowsIcon />
          {t("splitScreen.splitDown")}
          <DropdownMenuShortcut>{SPLIT_DOWN_KEYS}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>
          {activeIsSplit
            ? t("splitScreen.applyLayout")
            : t("splitScreen.layouts")}
        </DropdownMenuLabel>
        <div className="grid grid-cols-4 gap-1">
          {SPLIT_PRESETS.map((preset) => (
            <DropdownMenuItem
              key={preset.id}
              className={`h-touch justify-center p-1 text-fg-dim data-highlighted:text-fg [&_svg]:size-full ${kit.lineBox}`}
              title={t(preset.titleKey)}
              aria-label={t(preset.titleKey)}
              onSelect={() => onPreset(preset.id)}
            >
              {/* An icon column item, so the menu adds no space before it. */}
              <div className="menu-icon h-control w-touch">
                <PresetThumb id={preset.id} />
              </div>
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("splitScreen.shortcuts")}</DropdownMenuLabel>
        <ShortcutRow label={t("splitScreen.shortcutNavigate")}>
          {paneNavHotkeyLabel()}
        </ShortcutRow>
        <ShortcutRow label={t("splitScreen.zoom")}>{ZOOM_KEYS}</ShortcutRow>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
