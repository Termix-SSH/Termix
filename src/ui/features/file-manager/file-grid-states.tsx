import { createPortal } from "react-dom";
import { kit } from "@/components/kit-looks";
import { LoadingState } from "@/components/loading-state";
import {
  ArrowSwitchIcon,
  ArrowUpLeftIcon,
  DownloadIcon,
  FileDirectoryIcon,
  GitCompareIcon,
  UploadIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import type { FileManagerGridProps } from "./file-grid-parts";
import type { useGridDrag } from "./useGridDrag";
import type { useGridLayout } from "./useGridLayout";

type Layout = ReturnType<typeof useGridLayout>;

/** The pinned ".." entry: opens the parent and takes drops for it. */
export function ParentEntry({
  props,
  layout,
  drag,
}: {
  props: FileManagerGridProps;
  layout: Layout;
  drag: ReturnType<typeof useGridDrag>;
}) {
  const { parentPath, onNavigateUp, viewMode } = props;
  const { t, compact, listColumns, dragState } = layout;
  if (!parentPath || !onNavigateUp) return null;
  const entry = { name: "..", path: parentPath, type: "directory" as const };
  const isTarget = dragState.target?.path === parentPath;
  const list = viewMode === "list";
  return (
    <button
      type="button"
      data-parent-entry
      title={t("fileManager.goToParentFolder")}
      aria-label={t("fileManager.goToParentFolder")}
      style={
        list
          ? { gridTemplateColumns: listColumns.gridTemplateColumns }
          : undefined
      }
      className={cn(
        list
          ? `grid h-row w-full gap-2 px-3 items-center text-start cursor-pointer select-none text-normal ${kit.hover}`
          : `flex items-center gap-2 rounded-control cursor-pointer select-none text-small ${kit.hover}`,
        !list && (compact ? "-mx-2 -mt-2 px-2 py-1" : "-mx-3 -mt-3 px-3 py-1"),
        isTarget && `${kit.selected} ${kit.dropBox} ${kit.pickedColor}`,
      )}
      onClick={(e) => {
        e.stopPropagation();
        onNavigateUp();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDragOver={(e) => drag.handleFileDragOver(e, entry)}
      onDragLeave={(e) => drag.handleFileDragLeave(e, entry)}
      onDrop={(e) => drag.handleFileDrop(e, entry)}
    >
      {list ? (
        <div className="flex items-center gap-3 overflow-hidden pointer-events-none">
          <div className="shrink-0">
            <ArrowUpLeftIcon className="size-4 text-fg-dim" />
          </div>
          <span className="font-strong text-fg-dim">..</span>
        </div>
      ) : (
        <>
          <ArrowUpLeftIcon className="size-icon text-fg-dim pointer-events-none" />
          <span className="font-strong text-fg-dim pointer-events-none">
            ..
          </span>
        </>
      )}
    </button>
  );
}

/** Loading, a failed load, no search results or an empty folder. */
export function EmptyFolder({
  props,
  t,
}: {
  props: FileManagerGridProps;
  t: Layout["t"];
}) {
  const { isLoading, listError, searchQuery } = props;
  if (isLoading) return <LoadingState label={t("common.loading")} />;
  if (listError && !searchQuery)
    return (
      <div
        role="alert"
        className="flex max-w-dialog flex-col items-center gap-1 px-4 text-center"
      >
        <FileDirectoryIcon className="size-control text-fg-dim" />
        <span className="text-small font-strong text-fg">
          {t("fileManager.failedToLoadDirectory")}
        </span>
        <span className="text-small break-words select-text">{listError}</span>
      </div>
    );
  return (
    <>
      <FileDirectoryIcon className="size-control text-fg-dim" />
      <span className="text-small">
        {searchQuery
          ? t("fileManager.noSearchResults", {
              query: searchQuery,
              // React already escapes the text.
              interpolation: { escapeValue: false },
            })
          : t("fileManager.emptyFolder")}
      </span>
    </>
  );
}

/** Shown over the pane while something from outside is dragged over it. */
export function DropHint({ layout }: { layout: Layout }) {
  const { t, dragState } = layout;
  const local = dragState.type === "local";
  if (dragState.type !== "external" && !(local && !dragState.target))
    return null;
  return (
    <div
      className={`absolute inset-0 flex items-center justify-center z-10 pointer-events-none ${kit.hoverFill}`}
    >
      <div
        className={`text-center p-6 flex flex-col items-center gap-4 ${kit.hoverFill} ${kit.pickedBox}`}
      >
        <UploadIcon className="size-touch text-accent" />
        <p className="text-small font-strong text-link">
          {local
            ? t("fileManager.dropToUploadHere")
            : t("fileManager.dragFilesToUpload")}
        </p>
      </div>
    </div>
  );
}

function dragAction(layout: Layout) {
  const { t, dragState } = layout;
  const { target } = dragState;
  if (!target) {
    const files =
      dragState.files.length > 0
        ? dragState.files
        : dragState.draggedFiles || [];
    return {
      Icon: DownloadIcon,
      text: t("fileManager.dragOutsideToDownload", { count: files.length }),
    };
  }
  return target.type === "directory"
    ? {
        Icon: ArrowSwitchIcon,
        text: t("fileManager.moveTo", { name: target.name }),
      }
    : {
        Icon: GitCompareIcon,
        text: t("fileManager.diffCompareWith", { name: target.name }),
      };
}

/** Follows the pointer and says what letting go will do. */
export function DragBadge({ layout }: { layout: Layout }) {
  const { dragState } = layout;
  const hasFiles =
    dragState.files.length > 0 || !!dragState.draggedFiles?.length;
  if (dragState.type !== "internal" || !hasFiles || !dragState.mousePosition)
    return null;
  const { Icon, text } = dragAction(layout);
  const { x, y } = dragState.mousePosition;
  return createPortal(
    <div
      className="fixed pointer-events-none"
      style={{
        left: Math.min(Math.max(x + 40, 0), window.innerWidth - 300),
        top: Math.max(Math.min(y - 80, window.innerHeight - 100), 0),
        zIndex: 999999,
      }}
    >
      <div
        className={`rounded-control px-3 py-2 flex items-center gap-2 ${kit.content} ${kit.floatShadow} ${kit.lineBox}`}
      >
        <Icon className="size-icon text-accent" />
        <span className="text-small font-strong text-fg">{text}</span>
      </div>
    </div>,
    document.body,
  );
}
