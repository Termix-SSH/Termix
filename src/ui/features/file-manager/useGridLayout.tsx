import { remToPx } from "@/theme/length";
import { useTranslation } from "@/app-api";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type DragState,
  type FileManagerGridProps,
  LIST_COLUMNS_STORAGE_KEY,
} from "./file-grid-parts";
import { LIST_COLUMNS } from "@/features/file-manager/file-icons.tsx";
import { useResizableColumns } from "./hooks/useResizableColumns.ts";
export function useGridLayout(props: FileManagerGridProps) {
  const {
    files,
    selectedFiles,
    onFileIntent,
    viewMode = "grid",
    density = "comfortable",
    editingFile,
    createIntent,
  } = props;

  const { t } = useTranslation();
  const gridRef = useRef<HTMLDivElement>(null);
  const clickingFileRef = useRef(false);
  const selectedDirectory =
    selectedFiles.length === 1 && selectedFiles[0].type === "directory"
      ? selectedFiles[0]
      : undefined;
  useEffect(() => {
    if (gridRef.current === document.activeElement && selectedDirectory) {
      onFileIntent?.(selectedDirectory);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another folder counts, not a new object for the same one
  }, [selectedDirectory?.path, onFileIntent]);
  const [editingName, setEditingName] = useState("");
  const [gridCols, setGridCols] = useState(4);

  const compact = density === "compact";
  const [rowSizes, setRowSizes] = useState({ row: 30, head: 30 });
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      const row = remToPx(el, "--tmx-row", 30);
      const head = remToPx(el, "--tmx-table-head", 30);
      setRowSizes((prev) =>
        prev.row === row && prev.head === head ? prev : { row, head },
      );
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(document.documentElement, { attributes: true });
    return () => observer.disconnect();
  }, []);
  const LIST_ROW_H = rowSizes.row;
  // One fixed row stride (cell plus gap) so the spacing never depends on
  // what a row happens to contain or when it was measured.
  const GRID_ROW_H = compact ? 84 : 112;
  const LIST_HEADER_H = rowSizes.head;
  const CONTENT_PAD = compact ? 8 : 16;
  const GRID_GAP = compact ? 8 : 16;
  const GRID_CELL = compact ? 76 : 112;

  const [dragState, setDragState] = useState<DragState>({
    type: "none",
    files: [],
    counter: 0,
  });

  // Responsive column count for grid virtualization (matches Tailwind breakpoints roughly).
  useEffect(() => {
    if (viewMode !== "grid") return;
    const el = gridRef.current;
    if (!el) return;

    const updateCols = () => {
      const w = el.clientWidth - CONTENT_PAD * 2;
      const n = Math.max(
        2,
        Math.min(10, Math.floor((w + GRID_GAP) / GRID_CELL)),
      );
      setGridCols(n);
    };
    updateCols();
    const ro = new ResizeObserver(updateCols);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, CONTENT_PAD, GRID_GAP, GRID_CELL]);

  const selectedPaths = useMemo(
    () => new Set(selectedFiles.map((f) => f.path)),
    [selectedFiles],
  );
  const dragPaths = useMemo(
    () => new Set(dragState.files.map((f) => f.path)),
    [dragState.files],
  );
  const gridRowCount = useMemo(
    () => (viewMode === "grid" ? Math.ceil(files.length / gridCols) : 0),
    [viewMode, files.length, gridCols],
  );

  const listVirtualizer = useVirtualizer({
    count: viewMode === "list" ? files.length : 0,
    getScrollElement: () => gridRef.current,
    estimateSize: () => LIST_ROW_H,
    overscan: 16,
    getItemKey: (index) => files[index]?.path ?? index,
    enabled: viewMode === "list" && files.length > 0,
  });

  const storedColumns = useResizableColumns({
    storageKey: LIST_COLUMNS_STORAGE_KEY,
    columns: LIST_COLUMNS,
  });
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth)
        setNarrow(el.clientWidth < remToPx(el, "--tmx-dialog", 480));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const listColumns = narrow
    ? {
        ...storedColumns,
        gridTemplateColumns: storedColumns.isVisible("size")
          ? "minmax(0,1fr) max-content"
          : "minmax(0,1fr)",
        isVisible: (key: string) =>
          key === "size" && storedColumns.isVisible(key),
      }
    : storedColumns;
  const [columnMenu, setColumnMenu] = useState<{
    x: number;
    y: number;
    visible: boolean;
  }>({ x: 0, y: 0, visible: false });
  const closeColumnMenu = useCallback(
    () => setColumnMenu((prev) => ({ ...prev, visible: false })),
    [],
  );

  const gridVirtualizer = useVirtualizer({
    count: gridRowCount,
    getScrollElement: () => gridRef.current,
    estimateSize: () => GRID_ROW_H,
    overscan: 6,
    getItemKey: (index) => `row-${index}`,
    enabled: viewMode === "grid" && files.length > 0,
  });

  useLayoutEffect(() => {
    if (viewMode === "list") listVirtualizer.measure();
    else gridVirtualizer.measure();
    // Keyed on the list itself: another folder with the same number of
    // entries would otherwise keep this folder's measured row heights.
  }, [
    viewMode,
    density,
    rowSizes,
    files,
    editingFile?.path,
    createIntent,
    gridCols,
    gridVirtualizer,
    listVirtualizer,
  ]);

  // A hidden tab (display:none) collapses the scroller and the browser resets
  // its scrollTop without a scroll event, leaving the virtualizers with a stale
  // offset and rect. Re-sync them when the scroller becomes visible again.
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    let wasHidden = el.clientHeight === 0;
    const ro = new ResizeObserver(() => {
      const hidden = el.clientHeight === 0;
      if (wasHidden && !hidden) {
        for (const v of [listVirtualizer, gridVirtualizer]) {
          v.scrollOffset = el.scrollTop;
          v.measure();
        }
      }
      wasHidden = hidden;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [listVirtualizer, gridVirtualizer]);
  return {
    dragState,
    setDragState,
    setEditingName,
    editingName,
    gridRef,
    LIST_ROW_H,
    CONTENT_PAD,
    LIST_HEADER_H,
    GRID_ROW_H,
    gridRowCount,
    GRID_GAP,
    gridCols,
    clickingFileRef,
    selectedPaths,
    t,
    listColumns,
    compact,
    selectedDirectory,
    gridVirtualizer,
    dragPaths,
    setColumnMenu,
    columnMenu,
    closeColumnMenu,
    listVirtualizer,
  };
}
