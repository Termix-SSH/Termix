import type { FileManagerGridProps } from "../file-grid-parts";
import { shortcutKey } from "./shortcut-key";

export interface GridShortcut {
  run: () => void;
  /** Leaves the key's own meaning in place. */
  keepDefault?: boolean;
}

/** Whether a key press belongs to a field, a menu or another part. */
export function isKeyForSomethingElse(
  grid: HTMLElement,
  event: KeyboardEvent,
): boolean {
  const visible =
    typeof grid.checkVisibility === "function"
      ? grid.checkVisibility({ visibilityProperty: true })
      : grid.offsetParent !== null;
  if (!visible || event.defaultPrevented || event.isComposing) return true;
  if (grid.closest('[data-split-focused="false"]')) return true;
  const focused = document.activeElement as HTMLElement | null;
  return (
    !!focused &&
    (focused.tagName === "INPUT" ||
      focused.tagName === "TEXTAREA" ||
      focused.contentEditable === "true" ||
      !!focused.closest(
        '[role="menu"],[role="dialog"],button,[role="button"],[data-testid="local-file-pane"]',
      ))
  );
}

export function pickFiles(onPicked: (files: FileList) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = (event) => {
    const { files } = event.target as HTMLInputElement;
    if (files) onPicked(files);
  };
  input.click();
}

type Table = Record<string, (() => GridShortcut | undefined) | undefined>;

/** Key to action. An entry gives nothing when its action is not possible. */
function shortcutTable(props: FileManagerGridProps, shift: boolean): Table {
  const { files, selectedFiles, deletingPaths } = props;
  const run = (action: (() => void) | undefined) => action && { run: action };
  const withSelection = (action?: (selected: typeof files) => void) =>
    run(
      action && selectedFiles.length > 0
        ? () => action(selectedFiles)
        : undefined,
    );
  const withOne = (action?: (file: (typeof files)[number]) => void) =>
    run(
      action && selectedFiles.length === 1
        ? () => action(selectedFiles[0])
        : undefined,
    );
  const rename = () => withOne(props.onStartEdit);
  return {
    Escape: () => ({
      run: () => props.onSelectionChange([]),
      keepDefault: true,
    }),
    Delete: () => {
      const { onDelete } = props;
      if (!onDelete || selectedFiles.length === 0) return undefined;
      return {
        run: () => onDelete(selectedFiles, { permanent: shift }),
        keepDefault: true,
      };
    },
    F2: rename,
    F6: rename,
    Enter: () => withOne(props.onFileOpen),
    "mod+a": () =>
      run(() =>
        props.onSelectionChange(
          files.filter((file) => !deletingPaths?.has(file.path)),
        ),
      ),
    "mod+c": () => withSelection(props.onCopy),
    "mod+x": () => withSelection(props.onCut),
    "mod+v": () => run(props.hasClipboard ? props.onPaste : undefined),
    "mod+z": () => run(props.onUndo),
    "mod+d": () => withSelection(props.onDownload),
    "mod+n": () => run(shift ? props.onNewFolder : props.onNewFile),
    "mod+u": () => {
      const { onUpload } = props;
      return run(onUpload && (() => pickFiles(onUpload)));
    },
    "mod+y": () => run(props.onRefresh),
  };
}

export function gridShortcut(
  event: KeyboardEvent,
  props: FileManagerGridProps,
): GridShortcut | undefined {
  const key = shortcutKey(event);
  const table = shortcutTable(props, event.shiftKey);
  const letter = key.length === 1 ? key.toLowerCase() : key;
  const mod = event.ctrlKey || event.metaKey;
  const entry =
    mod && letter.length === 1 ? table[`mod+${letter}`] : table[letter];
  return entry?.();
}

/**
 * The next item whose name starts with what was typed, looking on from the
 * current one, or -1. Typing more letters keeps the current one if it still fits.
 */
export function typeAheadIndex(
  names: string[],
  prefix: string,
  current: number,
  skip: (index: number) => boolean,
): number {
  const start = prefix.length > 1 ? Math.max(current, 0) : current + 1;
  for (let offset = 0; offset < names.length; offset++) {
    const index = (start + offset) % names.length;
    if (!skip(index) && names[index].toLocaleLowerCase().startsWith(prefix)) {
      return index;
    }
  }
  return -1;
}
