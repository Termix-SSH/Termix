import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/context-menu";
import { NavRow } from "@/components/frame-kit";
import { AppsIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useShellController } from "../controller/ShellControllerProvider";
import { setPinnedPages, togglePinnedPage } from "../layout/use-layout";
import { usePagePins, usePages } from "./pages";

const DRAG_TYPE = "application/x-termix-page";

/** Shortest and tallest the pinned area may be dragged, in px. */
export const PINNED_MIN = 30;

/**
 * The tallest the pinned area may get before it scrolls: what the user
 * dragged it to, never more than its rows need, never under one row.
 */
export function clampPinnedHeight(
  wanted: number,
  content: number,
  room: number,
): number {
  const most = Math.max(PINNED_MIN, Math.min(content, room));
  return Math.round(Math.min(most, Math.max(PINNED_MIN, wanted)));
}

/** Pins in a new order: `id` moved to where `target` is. */
export function movePin(pinned: string[], id: string, target: string) {
  if (!pinned.includes(id) || !pinned.includes(target) || id === target)
    return pinned;
  const next = pinned.filter((other) => other !== id);
  next.splice(next.indexOf(target), 0, id);
  return next;
}

/** The pinned pages at the top of the sidebar, in the user's order. */
export function PinnedPages({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { callbacks, tabs } = useShellController();
  const pages = usePages();
  const { pinned, locked } = usePagePins();
  return (
    <>
      {pinned.map((id) => {
        const page = pages.find((p) => p.id === id);
        if (!page) return null;
        const Icon = page.icon ?? page.pluginIcon ?? AppsIcon;
        return (
          <ContextMenu key={id}>
            <ContextMenuTrigger asChild>
              <NavRow
                draggable={!locked}
                onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, id)}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes(DRAG_TYPE))
                    e.preventDefault();
                }}
                onDrop={(e) =>
                  setPinnedPages(
                    movePin(pinned, e.dataTransfer.getData(DRAG_TYPE), id),
                  )
                }
                icon={<Icon />}
                label={page.label}
                selected={tabs.active?.type === page.tabType}
                onClick={() => {
                  callbacks.openRailView(id);
                  onNavigate?.();
                }}
              />
            </ContextMenuTrigger>
            {!locked && (
              <ContextMenuContent>
                <ContextMenuItem onSelect={() => togglePinnedPage(id, pinned)}>
                  {t("frame.unpin")}
                </ContextMenuItem>
              </ContextMenuContent>
            )}
          </ContextMenu>
        );
      })}
    </>
  );
}
