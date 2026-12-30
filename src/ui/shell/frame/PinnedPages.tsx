import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/context-menu";
import { NavRow } from "@/components/frame-kit";
import { AppsIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useShell } from "@/shell/controller/shell-context";
import { setPinnedPages, togglePinnedPage } from "../layout/use-layout";
import { usePagePins, usePages } from "./pages";
import { movePin, stepPin } from "@/shell/frame/pinned-pages-math";

const DRAG_TYPE = "application/x-termix-page";

/** The pinned pages at the top of the sidebar, in the user's order. */
export function PinnedPages({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const callbacks = useShell((shell) => shell.callbacks);
  const activeType = useShell((shell) => shell.tabs.active?.type);
  const pages = usePages();
  const { pinned, locked } = usePagePins();
  return (
    <>
      {pinned.map((id, index) => {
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
                selected={activeType === page.tabType}
                onClick={() => {
                  callbacks.openRailView(id);
                  onNavigate?.();
                }}
              />
            </ContextMenuTrigger>
            {!locked && (
              <ContextMenuContent>
                <ContextMenuItem
                  disabled={index === 0}
                  onSelect={() => setPinnedPages(stepPin(pinned, id, -1))}
                >
                  {t("common.moveUp")}
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={index === pinned.length - 1}
                  onSelect={() => setPinnedPages(stepPin(pinned, id, 1))}
                >
                  {t("common.moveDown")}
                </ContextMenuItem>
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
