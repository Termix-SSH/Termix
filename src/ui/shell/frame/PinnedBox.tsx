import { useRef, useState, type RefObject } from "react";
import { useTranslation } from "@/app-api";
import { Pane } from "@/components/pane";
import { SplitHandle } from "@/components/split-handle";
import { rem, remScale } from "@/lib/rem";
import { setLayout } from "../layout/use-layout";
import { PinnedPages } from "./PinnedPages";
import {
  clampPinnedHeight,
  pinnedContentHeight,
} from "@/shell/frame/pinned-pages-math";

/** The pinned pages above the host tree, with a handle to size them. */
export function PinnedBox({
  sidebar,
  height,
  isMobile,
  onNavigate,
}: {
  sidebar: RefObject<HTMLElement | null>;
  /** The saved height in rem, 0 for the default. */
  height: number;
  isMobile: boolean;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const pinBox = useRef<HTMLDivElement>(null);
  // While dragging, the height lives here; it is saved once on release.
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const pinnedHeight = dragHeight ?? height;
  const pendingHeight = useRef<number | null>(null);
  const resize = (delta: number) => {
    const box = pinBox.current;
    if (!box) return;
    const scale = remScale();
    // The host tree keeps room for its toolbar and a few rows.
    const room = (sidebar.current?.clientHeight ?? 0) - 160 * scale;
    const next = clampPinnedHeight(
      box.getBoundingClientRect().height + delta,
      pinnedContentHeight(box),
      room,
    );
    pendingHeight.current = next / scale;
    setDragHeight(pendingHeight.current);
  };
  const save = () => {
    if (pendingHeight.current !== null)
      setLayout({ pinnedHeight: pendingHeight.current });
    pendingHeight.current = null;
    setDragHeight(null);
  };
  const sized = pinnedHeight > 0 && !isMobile;
  return (
    <>
      <Pane
        ref={pinBox}
        area="frame"
        edge="top"
        data-testid="pinned-pages"
        className={"shrink-0 overflow-y-auto" + (sized ? "" : " max-h-2/5")}
        style={sized ? { maxHeight: rem(pinnedHeight) } : undefined}
      >
        <PinnedPages onNavigate={onNavigate} />
      </Pane>
      {!isMobile && (
        <div className="relative shrink-0">
          <SplitHandle
            orientation="horizontal"
            label={t("frame.resizePinned")}
            onResize={resize}
            onResizeEnd={save}
          />
        </div>
      )}
    </>
  );
}
