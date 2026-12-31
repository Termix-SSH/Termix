import { inlineSign } from "@/i18n/direction";
import { useEffect, useRef, useState } from "react";
import type { FileManagerGridProps } from "./file-grid-parts";
import { pageSteps } from "./grid-active";
import {
  gridShortcut,
  isKeyForSomethingElse,
  typeAheadIndex,
} from "./lib/grid-keys";
import type { useGridLayout } from "./useGridLayout";

/** Typed letters further apart than this start a new name. */
const TYPE_AHEAD_MS = 700;

/** Handles the keys and answers which selected file is the current one. */
export function useGridKeyboard(
  props: FileManagerGridProps,
  layout: ReturnType<typeof useGridLayout>,
) {
  const { gridRef, gridCols, gridVirtualizer, listVirtualizer } = layout;
  const jump = useRef({ text: "", time: 0 });
  const range = useRef({ anchor: "", cursor: "" });
  const [cursor, setCursor] = useState("");
  const { files, selectedFiles, deletingPaths, onNavigateUp } = props;
  const tiles = props.viewMode !== "list";
  const deleting = (index: number) => !!deletingPaths?.has(files[index].path);

  /** The end of a Shift range that stays put, and the end that moves. */
  const rangeEnds = () => {
    const anchorFile = selectedFiles.find(
      (file) => file.path === range.current.anchor,
    );
    const cursorFile =
      anchorFile &&
      selectedFiles.find((file) => file.path === range.current.cursor);
    const current = files.findIndex(
      (file) => file.path === (cursorFile ?? selectedFiles.at(-1))?.path,
    );
    const anchor =
      anchorFile && cursorFile ? files.indexOf(anchorFile) : current;
    return { current, anchor };
  };

  const select = (next: number, anchor: number) => {
    range.current = { anchor: files[anchor].path, cursor: files[next].path };
    setCursor(files[next].path);
    props.onSelectionChange(
      files
        .slice(Math.min(anchor, next), Math.max(anchor, next) + 1)
        .filter((file) => !deletingPaths?.has(file.path)),
    );
    if (tiles) {
      gridVirtualizer.scrollToIndex(Math.floor(next / gridCols), {
        align: "auto",
      });
    } else listVirtualizer.scrollToIndex(next, { align: "auto" });
  };

  /** Arrows, Page keys and the ends. */
  const move = (event: KeyboardEvent, delta: number) => {
    event.preventDefault();
    const { current, anchor } = rangeEnds();
    // With nothing selected a key starts at the top, End at the bottom.
    const from =
      current >= 0 ? current + delta : event.key === "End" ? delta : 0;
    const next = Math.max(0, Math.min(files.length - 1, from));
    if (deleting(next)) return;
    select(next, event.shiftKey && current >= 0 ? anchor : next);
  };

  /** Typing a name jumps to it. */
  const typeAhead = (event: KeyboardEvent) => {
    const now = Date.now();
    const letter = event.key.toLocaleLowerCase();
    const prefix =
      now - jump.current.time < TYPE_AHEAD_MS
        ? jump.current.text + letter
        : letter;
    jump.current = { text: prefix, time: now };
    const next = typeAheadIndex(
      files.map((file) => file.name),
      prefix,
      rangeEnds().current,
      deleting,
    );
    if (next < 0) return;
    event.preventDefault();
    select(next, next);
  };

  const goesUp = (event: KeyboardEvent) =>
    (event.key === "Backspace" || (event.altKey && event.key === "ArrowUp")) &&
    !event.ctrlKey &&
    !event.metaKey;

  const stepFor = (grid: HTMLElement, event: KeyboardEvent) => {
    if (event.altKey) return undefined;
    const row = tiles ? gridCols : 1;
    const steps: Record<string, number> = {
      ArrowDown: row,
      ArrowUp: -row,
      ArrowLeft: -inlineSign(),
      ArrowRight: inlineSign(),
      ...pageSteps(grid, files.length, row),
    };
    return steps[event.key];
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const grid = gridRef.current;
    if (!grid || isKeyForSomethingElse(grid, event)) return;
    if (onNavigateUp && goesUp(event)) {
      event.preventDefault();
      onNavigateUp();
      return;
    }
    if (files.length) {
      const delta = stepFor(grid, event);
      if (delta !== undefined) return move(event, delta);
      const printable =
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey;
      if (printable) return typeAhead(event);
    }
    const shortcut = gridShortcut(event, props);
    if (!shortcut) return;
    if (!shortcut.keepDefault) event.preventDefault();
    shortcut.run();
  };

  const latest = useRef(handleKeyDown);
  latest.current = handleKeyDown;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => latest.current(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);

  return selectedFiles.some((file) => file.path === cursor)
    ? cursor
    : selectedFiles.at(-1)?.path;
}
