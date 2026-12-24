import { inlineSign } from "@/i18n/direction";
import { useEffect, useRef, useState } from "react";
import type { FileManagerGridProps } from "./file-grid-parts";
import { pageSteps } from "./grid-active";
import { shortcutKey } from "./lib/shortcut-key";
import type { useGridLayout } from "./useGridLayout";
/** Handles the keys and answers which selected file is the current one. */
export function useGridKeyboard(
  props: FileManagerGridProps,
  layout: ReturnType<typeof useGridLayout>,
) {
  const { gridRef, gridCols, gridVirtualizer, listVirtualizer } = layout;
  const jump = useRef({ text: "", time: 0 });
  const range = useRef({ anchor: "", cursor: "" });
  const [cursor, setCursor] = useState("");
  const {
    files,
    selectedFiles,
    deletingPaths,
    onFileOpen,
    onSelectionChange,
    onRefresh,
    onUpload,
    onDownload,
    onStartEdit,
    onDelete,
    onCopy,
    onCut,
    onPaste,
    onUndo,
    hasClipboard,
    onNewFile,
    onNewFolder,
    onNavigateUp,
  } = props;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const grid = gridRef.current;
      if (!grid) return;
      const isVisible =
        typeof grid.checkVisibility === "function"
          ? grid.checkVisibility({ visibilityProperty: true })
          : grid.offsetParent !== null;
      if (!isVisible) return;

      const activeElement = document.activeElement;
      if (
        activeElement &&
        (activeElement.tagName === "INPUT" ||
          activeElement.tagName === "TEXTAREA" ||
          (activeElement as HTMLElement).contentEditable === "true")
      ) {
        return;
      }

      if (
        event.defaultPrevented ||
        event.isComposing ||
        grid.closest('[data-split-focused="false"]') ||
        activeElement?.closest(
          '[role="menu"],[role="dialog"],button,[role="button"],[data-testid="local-file-pane"]',
        )
      )
        return;

      if (
        onNavigateUp &&
        (event.key === "Backspace" ||
          (event.altKey && event.key === "ArrowUp")) &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        event.preventDefault();
        onNavigateUp();
        return;
      }

      const tiles = props.viewMode !== "list";
      const steps: Record<string, number> = {
        ArrowDown: tiles ? gridCols : 1,
        ArrowUp: tiles ? -gridCols : -1,
        ArrowLeft: -inlineSign(),
        ArrowRight: inlineSign(),
        ...pageSteps(grid, files.length, tiles ? gridCols : 1),
      };
      const delta = event.altKey ? undefined : steps[event.key];
      const printable =
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey;
      if (files.length && (delta !== undefined || printable)) {
        const anchorFile = selectedFiles.find(
          (f) => f.path === range.current.anchor,
        );
        const cursorFile =
          anchorFile &&
          selectedFiles.find((f) => f.path === range.current.cursor);
        const current = files.findIndex(
          (f) => f.path === (cursorFile ?? selectedFiles.at(-1))?.path,
        );
        let next = Math.max(
          0,
          Math.min(files.length - 1, current < 0 ? 0 : current + (delta ?? 0)),
        );
        if (printable) {
          const now = Date.now();
          const key = event.key.toLocaleLowerCase();
          const prefix =
            now - jump.current.time < 700 ? jump.current.text + key : key;
          jump.current = { text: prefix, time: now };
          const start = prefix.length > 1 ? Math.max(current, 0) : current + 1;
          let found = false;
          for (let offset = 0; offset < files.length; offset++) {
            next = (start + offset) % files.length;
            if (
              !deletingPaths?.has(files[next].path) &&
              files[next].name.toLocaleLowerCase().startsWith(prefix)
            ) {
              found = true;
              break;
            }
          }
          if (!found) return;
        }
        event.preventDefault();
        if (deletingPaths?.has(files[next].path)) return;
        const extend = delta !== undefined && event.shiftKey && current >= 0;
        const anchor = extend
          ? cursorFile
            ? files.indexOf(anchorFile!)
            : current
          : next;
        range.current = {
          anchor: files[anchor].path,
          cursor: files[next].path,
        };
        setCursor(files[next].path);
        onSelectionChange(
          files
            .slice(Math.min(anchor, next), Math.max(anchor, next) + 1)
            .filter((f) => !deletingPaths?.has(f.path)),
        );
        if (tiles)
          gridVirtualizer.scrollToIndex(Math.floor(next / gridCols), {
            align: "auto",
          });
        else listVirtualizer.scrollToIndex(next, { align: "auto" });
        return;
      }
      switch (shortcutKey(event)) {
        case "Escape":
          onSelectionChange([]);
          break;
        case "a":
        case "A":
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            onSelectionChange(files.filter((f) => !deletingPaths?.has(f.path)));
          }
          break;
        case "c":
        case "C":
          if (
            (event.ctrlKey || event.metaKey) &&
            selectedFiles.length > 0 &&
            onCopy
          ) {
            event.preventDefault();
            onCopy(selectedFiles);
          }
          break;
        case "x":
        case "X":
          if (
            (event.ctrlKey || event.metaKey) &&
            selectedFiles.length > 0 &&
            onCut
          ) {
            event.preventDefault();
            onCut(selectedFiles);
          }
          break;
        case "v":
        case "V":
          if ((event.ctrlKey || event.metaKey) && onPaste && hasClipboard) {
            event.preventDefault();
            onPaste();
          }
          break;
        case "z":
        case "Z":
          if ((event.ctrlKey || event.metaKey) && onUndo) {
            event.preventDefault();
            onUndo();
          }
          break;
        case "d":
        case "D":
          if (
            (event.ctrlKey || event.metaKey) &&
            selectedFiles.length > 0 &&
            onDownload
          ) {
            event.preventDefault();
            onDownload(selectedFiles);
          }
          break;
        case "n":
        case "N":
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            if (event.shiftKey && onNewFolder) {
              onNewFolder();
            } else if (!event.shiftKey && onNewFile) {
              onNewFile();
            }
          }
          break;
        case "u":
        case "U":
          if ((event.ctrlKey || event.metaKey) && onUpload) {
            event.preventDefault();
            const input = document.createElement("input");
            input.type = "file";
            input.multiple = true;
            input.onchange = (e) => {
              const files = (e.target as HTMLInputElement).files;
              if (files) onUpload(files);
            };
            input.click();
          }
          break;
        case "Delete":
          if (selectedFiles.length > 0 && onDelete) {
            onDelete(selectedFiles, { permanent: event.shiftKey });
          }
          break;
        case "F2":
        case "F6":
          if (selectedFiles.length === 1 && onStartEdit) {
            event.preventDefault();
            onStartEdit(selectedFiles[0]);
          }
          break;
        case "Enter":
          if (selectedFiles.length === 1) {
            event.preventDefault();
            onFileOpen(selectedFiles[0]);
          }
          break;
        case "y":
        case "Y":
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            onRefresh();
          }
          break;
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    selectedFiles,
    files,
    onSelectionChange,
    onRefresh,
    onDelete,
    onCopy,
    onCut,
    onPaste,
    onUndo,
    onDownload,
    onNewFile,
    onNewFolder,
    onUpload,
    onStartEdit,
    onNavigateUp,
    onFileOpen,
    hasClipboard,
    deletingPaths,
    props.viewMode,
    gridRef,
    gridCols,
    listVirtualizer,
    gridVirtualizer,
  ]);

  return selectedFiles.some((file) => file.path === cursor)
    ? cursor
    : selectedFiles.at(-1)?.path;
}
