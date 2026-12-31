import { inlineSign, isRtl, mirroredKey } from "@/i18n/direction";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { GrabberIcon, SlidersIcon, XIcon } from "@/components/icons";
import { remScale } from "@/lib/rem";
import { cn } from "@/lib/utils";
import {
  CARD_GAP,
  MAX_TILE_HEIGHT,
  MIN_TILE_COLUMNS,
  MIN_TILE_HEIGHT,
  TILE_COLUMNS,
  clampTileColumns,
  flowTiles,
  settleTiles,
  tileBottom,
  tileBoxes,
  tilesFromBoxes,
  type TileBox,
  type TileSlot,
} from "./layout";
import { ForeignInteractive } from "@/components/foreign/ForeignSlot";
import { DropdownMenuItem } from "@/components/dropdown-menu";
import { PointMenu } from "@/components/point-menu";

/** True while the element sits in a hidden page (display none). */
function offScreen(element: HTMLElement) {
  return element.checkVisibility?.() === false;
}

function scrollParent(element: HTMLElement | null) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

type Edge = "left" | "right" | "bottom" | "corner";
interface Proposal {
  x?: number;
  y?: number;
  w?: number;
  h?: number | null;
}
interface Interaction {
  id: string;
  kind: "move" | "resize";
  base: TileSlot[];
  proposal: Proposal;
  frame: { left: number; top: number; width: number; height?: number };
}

const DRAG_THRESHOLD = 4;
const SNAP = 8;
const SCROLL_EDGE = 48;

const styles = `
.tg-grid { position: relative; overflow-x: clip; }
.tg-tile { position: absolute; inset-inline-start: 0; top: 0; min-width: 0; display: flex; flex-direction: column; }
.tg-tile[data-active] { z-index: 40; }
.tg-tile[data-active="move"] { opacity: 0.85; cursor: grabbing; }
.tg-grid[data-edit-mode="true"] [data-slot="card-actions"] { display: none; }
.tg-grid[data-edit-mode="true"] .tg-tile { user-select: none; }
.tg-grid[data-edit-mode="true"] .tg-tile:not([data-active]) { cursor: grab; }
[data-tg-drop-preview] {
  position: absolute; inset-inline-start: 0; top: 0; z-index: 5; pointer-events: none; box-sizing: border-box;
  border-radius: var(--tmx-radius-card);
  background: var(--tmx-selected);
  border: var(--tmx-line-width) dashed var(--tmx-accent);
}
[dir="rtl"] .tg-edge-corner { cursor: nesw-resize; }
.tg-handle { position: absolute; z-index: 30; display: flex; touch-action: none; align-items: center; justify-content: center; }
.tg-handle > span { background: var(--tmx-fg-dim); }
.tg-handle:hover > span { background: var(--tmx-accent); }
.tg-edge-left, .tg-edge-right { top: var(--tmx-control); bottom: var(--tmx-space-4); width: var(--tmx-space-3); cursor: ew-resize; }
/* "left" and "right" are the start and end edges. */
.tg-edge-left { inset-inline-start: 0; }
.tg-edge-right { inset-inline-end: 0; }
.tg-edge-bottom { bottom: 0; inset-inline: var(--tmx-space-4); height: var(--tmx-space-3); cursor: ns-resize; }
.tg-edge-corner { bottom: 0; inset-inline-end: 0; width: var(--tmx-space-4); height: var(--tmx-space-4); cursor: nwse-resize; }
.tg-edge-corner::after { content: ""; width: var(--tmx-space-2); height: var(--tmx-space-2); border-inline-end: var(--tmx-line-width) solid var(--tmx-line); border-bottom: var(--tmx-line-width) solid var(--tmx-line); }
.tg-handle:focus-visible { outline: var(--tmx-line-width) solid var(--tmx-focus); }
.tg-card { height: 100%; }
.tg-card[data-fixed-height="true"] > .tg-content { overflow: hidden; }
.tg-card[data-fixed-height="true"] > .tg-content > * { height: 100%; }
`;

/** How far a pointer is from the side the columns are counted from. */
const fromStart = (clientX: number, rect: DOMRect) =>
  isRtl() ? rect.right - clientX : clientX - rect.left;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

function propose(base: TileSlot[], id: string, proposal: Proposal) {
  return base.map((slot) => (slot.id === id ? { ...slot, ...proposal } : slot));
}

const NO_DRAG =
  "button, a, input, select, textarea, label, [role=separator], [contenteditable=true], .tg-handle";

/** A key press, or a menu pick that does the same. */
type StepEvent = Pick<
  ReactKeyboardEvent,
  "key" | "shiftKey" | "preventDefault" | "stopPropagation"
>;
const pick = (key: string, shiftKey = false): StepEvent => ({
  key,
  shiftKey,
  preventDefault: () => {},
  stopPropagation: () => {},
});

interface TileGridProps {
  slots: TileSlot[];
  editMode: boolean;
  renderTile: (id: string) => ReactNode;
  /** Name of a tile, for the edit controls. */
  tileLabel: (id: string) => string;
  onChange: (slots: TileSlot[]) => void;
  /** Shows a settings button on each tile while editing. */
  onSettings?: (id: string) => void;
  /** Space between cards in unscaled px. */
  gap?: number;
  /** Below this width tiles stack in one column and editing is off. */
  stackBelow?: number;
  /** Below this width, outside edit mode, small tiles take half a row. */
  halfBelow?: number;
  minColumns?: number;
  minHeight?: number;
  /** Shown while editing an empty grid. */
  empty?: ReactNode;
  className?: string;
}

/**
 * A 12 column grid of tiles the user can drag and resize. Tiles keep their
 * column and settle upward, so a layout never has holes it did not ask for.
 */
export function GridCanvas({
  slots,
  editMode,
  renderTile,
  tileLabel,
  onChange,
  onSettings,
  gap = CARD_GAP,
  stackBelow = 640,
  halfBelow = 1000,
  minColumns = MIN_TILE_COLUMNS,
  minHeight = MIN_TILE_HEIGHT,
  empty,
  className,
}: TileGridProps) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const gridEl = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [active, setActive] = useState<Interaction | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const heightsRef = useRef(heights);
  heightsRef.current = heights;

  const scale = remScale();
  // Each card draws its own box, so the lines move with it while it is
  // dragged or resized.
  const inset = gap * scale;
  const settleGap = gap;
  const pitch = (width + inset) / TILE_COLUMNS;
  const stacked = width > 0 && width < stackBelow;
  const editing = editMode && !stacked;
  const halved = !editing && !stacked && width > 0 && width < halfBelow;

  const settled = useMemo(
    () => settleTiles(tileBoxes(slots, heights), settleGap),
    [slots, heights, settleGap],
  );
  const preview = useMemo(
    () =>
      active
        ? settleTiles(
            tileBoxes(
              propose(active.base, active.id, active.proposal),
              heights,
            ),
            settleGap,
          )
        : settled,
    [active, settled, heights, settleGap],
  );
  const shown = useMemo(
    () => (halved ? flowTiles(preview, settleGap) : preview),
    [halved, preview, settleGap],
  );
  const boxById = useMemo(
    () => new Map(shown.map((box) => [box.id, box])),
    [shown],
  );
  // Same elements across pointer moves, so tiles only re-render on new data.
  const content = useMemo(
    () =>
      new Map<string, ReactNode>(
        slots.map((slot) => [slot.id, renderTile(slot.id)]),
      ),
    [slots, renderTile],
  );

  // A frame shown after it loaded resizes the window, not the root.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    // A hidden page keeps its last layout, so leaving and coming back is free.
    const update = () => {
      if (offScreen(element)) return;
      setWidth(element.getBoundingClientRect().width || element.clientWidth);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  // An outside change (undo, reset, host switch) ends any drag in progress.
  useEffect(() => () => cancel.current?.(), [slots, editing]);

  const reportHeight = useCallback(
    (id: string, height: number) =>
      setHeights((previous) =>
        Math.abs((previous[id] ?? -1) - height) < 0.5
          ? previous
          : { ...previous, [id]: height },
      ),
    [],
  );

  const commit = (base: TileSlot[], id: string | null, proposal: Proposal) => {
    const next = id ? propose(base, id, proposal) : base;
    const boxes = settleTiles(tileBoxes(next, heightsRef.current), settleGap);
    onChange(tilesFromBoxes(next, boxes));
  };
  const settledBase = (): TileSlot[] =>
    slots.map((slot) => ({
      ...slot,
      y: settled.find((box) => box.id === slot.id)?.y ?? slot.y,
    }));

  const begin = (
    event: ReactPointerEvent<HTMLElement>,
    id: string,
    edge?: Edge,
  ) => {
    if (event.button !== 0 || !editing || cancel.current) return;
    const element = gridEl.current;
    const box = settled.find((b) => b.id === id);
    const slot = slots.find((s) => s.id === id);
    if (!element || !box || !slot) return;
    if (!edge) {
      const target = event.target as HTMLElement;
      if (target.closest(NO_DRAG) && !target.closest("[data-tg-grip]")) return;
      const native = event.nativeEvent;
      const scrolls =
        target.scrollHeight > target.clientHeight ||
        target.scrollWidth > target.clientWidth;
      if (
        scrolls &&
        (native.offsetX > target.clientWidth ||
          native.offsetY > target.clientHeight)
      )
        return;
    } else {
      event.preventDefault();
      event.stopPropagation();
    }
    const kind = edge ? "resize" : "move";
    const base = settledBase();
    const origin = element.getBoundingClientRect();
    const startLeft = box.x * pitch;
    const startTop = box.y * scale;
    const startWidth = box.w * pitch - inset;
    const startHeight = box.h * scale;
    const fixed = slot.h != null;
    const startX = event.clientX;
    const startY = event.clientY;
    const grabX = fromStart(startX, origin) - startLeft;
    const grabY = startY - origin.top - startTop;
    const scroller = scrollParent(element);
    const others = settled.filter((b) => b.id !== id);
    let pointer = { x: startX, y: startY };
    let started = kind === "resize";
    let current: Interaction | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;

    const compute = (): Interaction => {
      const rect = element.getBoundingClientRect();
      if (kind === "move") {
        const left = fromStart(pointer.x, rect) - grabX;
        const top = pointer.y - rect.top - grabY;
        return {
          id,
          kind,
          base,
          proposal: {
            x: clamp(Math.round(left / pitch), 0, TILE_COLUMNS - box.w),
            y: Math.max(0, top / scale),
          },
          frame: {
            left,
            top,
            width: startWidth,
            height: fixed ? startHeight : undefined,
          },
        };
      }
      const dx = (pointer.x - startX) * inlineSign();
      const dy = pointer.y - rect.top - (startY - origin.top);
      const proposal: Proposal = {};
      const frame: Interaction["frame"] = {
        left: startLeft,
        top: startTop,
        width: startWidth,
        height: fixed ? startHeight : undefined,
      };
      const minWidth = minColumns * pitch - inset;
      if (edge === "right" || edge === "corner") {
        const raw = clamp(
          startWidth + dx,
          minWidth,
          (TILE_COLUMNS - box.x) * pitch - inset,
        );
        proposal.w = Math.min(
          clampTileColumns((raw + inset) / pitch, minColumns),
          TILE_COLUMNS - box.x,
        );
        frame.width = raw;
      }
      if (edge === "left") {
        const right = box.x + box.w;
        const raw = clamp(startWidth - dx, minWidth, right * pitch - inset);
        proposal.w = Math.min(
          clampTileColumns((raw + inset) / pitch, minColumns),
          right,
        );
        proposal.x = right - proposal.w;
        frame.width = raw;
        frame.left = startLeft + startWidth - raw;
      }
      if (edge === "bottom" || edge === "corner") {
        let height =
          clamp(startHeight + dy, minHeight * scale, MAX_TILE_HEIGHT * scale) /
          scale;
        // Line up with the bottom of a nearby tile.
        for (const other of others) {
          const bottom = other.y + other.h - box.y;
          if (bottom >= minHeight && Math.abs(bottom - height) <= SNAP) {
            height = bottom;
            break;
          }
        }
        proposal.h = Math.round(height);
        frame.height = proposal.h * scale;
      }
      return { id, kind, base, proposal, frame };
    };
    const update = () => {
      current = compute();
      setActive(current);
    };
    const autoScroll = () => {
      if (!scroller) return;
      const rect = scroller.getBoundingClientRect();
      const step =
        pointer.y < rect.top + SCROLL_EDGE
          ? -12
          : pointer.y > rect.bottom - SCROLL_EDGE
            ? 12
            : 0;
      if (!step) return;
      const before = scroller.scrollTop;
      scroller.scrollTop += step;
      if (scroller.scrollTop !== before) update();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      pointer = { x: e.clientX, y: e.clientY };
      if (
        !started &&
        Math.hypot(pointer.x - startX, pointer.y - startY) < DRAG_THRESHOLD
      )
        return;
      if (!started) {
        started = true;
        window.getSelection?.()?.removeAllRanges();
        if (scroller) timer = setInterval(autoScroll, 16);
      }
      update();
    };
    const finish = (save: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancelled);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", blur);
      clearInterval(timer);
      cancel.current = null;
      setActive(null);
      if (save && started && current) commit(base, id, current.proposal);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId === event.pointerId) finish(true);
    };
    const cancelled = (e: PointerEvent) => {
      if (e.pointerId === event.pointerId) finish(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      finish(false);
    };
    const blur = () => finish(false);
    cancel.current = () => finish(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancelled);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", blur);
    if (started) update();
  };

  const moveByKey = (event: StepEvent, id: string) => {
    const box = settled.find((b) => b.id === id);
    if (!box || !event.key.startsWith("Arrow")) return;
    const near = settled.filter(
      (b) => b.id !== id && b.x < box.x + box.w && box.x < b.x + b.w,
    );
    let proposal: Proposal | null = null;
    const arrow = mirroredKey(event.key);
    if (arrow === "ArrowLeft" && box.x > 0) proposal = { x: box.x - 1 };
    if (arrow === "ArrowRight" && box.x + box.w < TILE_COLUMNS)
      proposal = { x: box.x + 1 };
    if (event.key === "ArrowUp") {
      const above = near
        .filter((b) => b.y < box.y)
        .sort((a, b) => b.y - a.y)[0];
      if (above) proposal = { y: Math.max(0, above.y - 1) };
    }
    if (event.key === "ArrowDown") {
      const below = near
        .filter((b) => b.y > box.y)
        .sort((a, b) => a.y - b.y)[0];
      if (below) proposal = { y: below.y + 1 };
    }
    event.preventDefault();
    if (proposal) commit(settledBase(), id, proposal);
  };

  const resizeByKey = (
    event: StepEvent,
    id: string,
    axis: "width" | "height",
  ) => {
    const box = settled.find((b) => b.id === id);
    if (!box) return;
    const keys =
      axis === "width" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    const pressed = mirroredKey(event.key);
    if (![...keys, "Home", "End"].includes(pressed)) return;
    event.preventDefault();
    event.stopPropagation();
    const sign = pressed === keys[1] ? 1 : -1;
    if (axis === "width") {
      const max = TILE_COLUMNS - box.x;
      const w =
        event.key === "Home"
          ? minColumns
          : event.key === "End"
            ? max
            : clamp(box.w + sign, minColumns, max);
      if (w !== box.w) commit(settledBase(), id, { w });
    } else {
      const current = Math.round(box.h);
      const h =
        event.key === "Home"
          ? minHeight
          : event.key === "End"
            ? MAX_TILE_HEIGHT
            : clamp(
                current + sign * (event.shiftKey ? 50 : 10),
                minHeight,
                MAX_TILE_HEIGHT,
              );
      if (h !== current) commit(settledBase(), id, { h });
    }
  };

  const remove = (id: string) =>
    commit(
      settledBase().filter((slot) => slot.id !== id),
      null,
      {},
    );

  const activeBox = active ? boxById.get(active.id) : undefined;
  const leftOf = (box: TileBox) => box.x * pitch;
  const widthOf = (box: TileBox) => box.w * pitch - inset;
  const height = Math.max(0, tileBottom(shown, settleGap) * scale - inset);
  // One tree for both layouts, so a card stays mounted when the width crosses
  // over. Stacked cards are in the order they are read.
  const ordered = stacked
    ? [...settled]
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((box) => slots.find((slot) => slot.id === box.id)!)
    : slots;

  return (
    <>
      {/* While editing, other plugins' views let the drag through. */}
      <ForeignInteractive interactive={!editing}>
        <div ref={root} className={className}>
          <div
            ref={gridEl}
            className={stacked ? "flex flex-col" : "tg-grid"}
            data-edit-mode={editing}
            style={stacked ? { gap: inset } : { height }}
          >
            <style>{styles}</style>
            {activeBox && (
              <div
                data-tg-drop-preview={activeBox.id}
                aria-hidden="true"
                style={{
                  transform: `translate(${leftOf(activeBox) * inlineSign()}px, ${activeBox.y * scale}px)`,
                  width: widthOf(activeBox),
                  height: activeBox.h * scale,
                }}
              />
            )}
            {ordered.map((slot) => {
              const box = boxById.get(slot.id)!;
              const frame = active?.id === slot.id ? active.frame : null;
              const tileHeight = frame
                ? frame.height
                : slot.h != null
                  ? slot.h * scale
                  : undefined;
              return (
                <Tile
                  key={slot.id}
                  id={slot.id}
                  stacked={
                    stacked
                      ? slot.h == null
                        ? {}
                        : slot.grow
                          ? { minHeight: slot.h * scale }
                          : { height: slot.h * scale }
                      : undefined
                  }
                  box={box}
                  label={tileLabel(slot.id)}
                  editMode={editing}
                  active={active?.id === slot.id ? active.kind : undefined}
                  left={frame ? frame.left : leftOf(box)}
                  top={frame ? frame.top : box.y * scale}
                  width={frame ? frame.width : widthOf(box)}
                  height={tileHeight}
                  measure={!stacked && slot.h == null}
                  scale={scale}
                  minColumns={minColumns}
                  minHeight={minHeight}
                  onHeight={reportHeight}
                  onPointerDown={(event, edge) => begin(event, slot.id, edge)}
                  onMoveKey={(event) => moveByKey(event, slot.id)}
                  onResizeKey={(event, axis) =>
                    resizeByKey(event, slot.id, axis)
                  }
                  onSettings={
                    onSettings ? () => onSettings(slot.id) : undefined
                  }
                  onRemove={() => remove(slot.id)}
                >
                  {content.get(slot.id)}
                </Tile>
              );
            })}
          </div>
          {editing && slots.length === 0 && (
            <div className="flex items-center justify-center rounded-card border border-dashed border-line py-6 text-small text-fg-dim">
              {empty ?? t("tileGrid.empty")}
            </div>
          )}
        </div>
      </ForeignInteractive>
    </>
  );
}

function Tile({
  id,
  stacked,
  box,
  label,
  editMode,
  active,
  left,
  top,
  width,
  height,
  measure,
  scale,
  minColumns,
  minHeight,
  onHeight,
  onPointerDown,
  onMoveKey,
  onResizeKey,
  onSettings,
  onRemove,
  children,
}: {
  id: string;
  /** Set while tiles stack in one column: the height it keeps, if any. */
  stacked?: { height?: number; minHeight?: number };
  box: TileBox;
  label: string;
  editMode: boolean;
  active?: Interaction["kind"];
  left: number;
  top: number;
  width: number;
  height?: number;
  /** The tile has no height of its own and reports its content's. */
  measure: boolean;
  scale: number;
  minColumns: number;
  minHeight: number;
  onHeight: (id: string, height: number) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>, edge?: Edge) => void;
  onMoveKey: (event: StepEvent) => void;
  onResizeKey: (event: StepEvent, axis: "width" | "height") => void;
  onSettings?: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const card = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const pressed = useRef({ x: 0, y: 0 });
  const steps: [string, StepEvent, "width" | "height" | null][] = [
    ["moveLeft", pick("ArrowLeft"), null],
    ["moveRight", pick("ArrowRight"), null],
    ["moveUp", pick("ArrowUp"), null],
    ["moveDown", pick("ArrowDown"), null],
    ["wider", pick(mirroredKey("ArrowRight")), "width"],
    ["narrower", pick(mirroredKey("ArrowLeft")), "width"],
    ["taller", pick("ArrowDown", true), "height"],
    ["shorter", pick("ArrowUp", true), "height"],
  ];
  // A stacked tile with no height of its own just takes its content's.
  const fixed = !stacked && !measure;

  // Tiles with no height of their own report their content's so the grid can
  // place them.
  useLayoutEffect(() => {
    const element = card.current;
    if (!element || !measure) return;
    const report = () => {
      if (offScreen(element)) return;
      onHeight(id, element.getBoundingClientRect().height / scale);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, measure, scale, onHeight]);

  const button =
    "flex size-6 items-center justify-center rounded-control bg-content text-fg-dim hover:bg-hover hover:text-fg";

  return (
    <div
      data-tg-tile={stacked ? undefined : id}
      data-tg-stacked={stacked ? id : undefined}
      data-active={active}
      className={stacked ? "flex w-full min-w-0 flex-col *:flex-1" : "tg-tile"}
      style={
        stacked ?? {
          transform: `translate(${left * inlineSign()}px, ${top}px)`,
          width,
          height,
        }
      }
      onPointerDown={editMode ? (event) => onPointerDown(event) : undefined}
    >
      <div
        ref={card}
        className={cn(
          "relative flex min-w-0 flex-col",
          !stacked && "tg-card",
          fixed && "min-h-0",
        )}
        data-tg-card={id}
        data-fixed-height={fixed}
      >
        <div className="tg-content flex min-h-0 flex-1 flex-col *:flex-1">
          {children}
        </div>
        {editMode && (
          <>
            <div className="pointer-events-none absolute inset-0 z-10 rounded-card outline-1 outline-dashed outline-accent -outline-offset-1" />
            <div className="absolute top-1 inset-e-1 z-20 flex items-center gap-1">
              <button
                type="button"
                className={cn(button, "cursor-grab active:cursor-grabbing")}
                title={t("tileGrid.move")}
                aria-label={t("tileGrid.moveTile", { tile: label })}
                aria-haspopup="menu"
                onKeyDown={onMoveKey}
                onPointerDown={(event) => {
                  pressed.current = { x: event.clientX, y: event.clientY };
                }}
                onClick={(event) => {
                  const { x, y } = pressed.current;
                  // The end of a drag is not a click on the grip.
                  const moved = Math.hypot(
                    event.clientX - x,
                    event.clientY - y,
                  );
                  if (event.detail > 0 && moved > 4) return;
                  const box = event.currentTarget.getBoundingClientRect();
                  setMenu({ x: box.left, y: box.bottom });
                }}
                data-tg-grip
              >
                <GrabberIcon className="size-3" />
              </button>
              {onSettings && (
                <button
                  type="button"
                  className={button}
                  title={t("tileGrid.settings", { tile: label })}
                  aria-label={t("tileGrid.settings", { tile: label })}
                  onClick={onSettings}
                >
                  <SlidersIcon className="size-3" />
                </button>
              )}
              <button
                type="button"
                onClick={onRemove}
                className={cn(button, "hover:border-error hover:text-error")}
                title={t("tileGrid.remove", { tile: label })}
                aria-label={t("tileGrid.remove", { tile: label })}
              >
                <XIcon className="size-3" />
              </button>
            </div>
            {menu && (
              <PointMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
                {steps.map(([name, step, axis]) => (
                  <DropdownMenuItem
                    key={name}
                    onSelect={() =>
                      axis ? onResizeKey(step, axis) : onMoveKey(step)
                    }
                  >
                    {t(`tileGrid.${name}`)}
                  </DropdownMenuItem>
                ))}
              </PointMenu>
            )}
            <div
              className="tg-handle tg-edge-left"
              aria-hidden="true"
              onPointerDown={(event) => onPointerDown(event, "left")}
            />
            {(["width", "height"] as const).map((axis) => (
              <div
                key={axis}
                role="separator"
                tabIndex={0}
                aria-orientation={axis === "width" ? "vertical" : "horizontal"}
                aria-label={`${label}: ${t(axis === "width" ? "tileGrid.width" : "tileGrid.height")}`}
                aria-valuemin={axis === "width" ? minColumns : minHeight}
                aria-valuemax={
                  axis === "width" ? TILE_COLUMNS : MAX_TILE_HEIGHT
                }
                aria-valuenow={axis === "width" ? box.w : Math.round(box.h)}
                title={t(
                  axis === "width" ? "tileGrid.width" : "tileGrid.height",
                )}
                className={`tg-handle ${axis === "width" ? "tg-edge-right" : "tg-edge-bottom"}`}
                onPointerDown={(event) =>
                  onPointerDown(event, axis === "width" ? "right" : "bottom")
                }
                onKeyDown={(event) => onResizeKey(event, axis)}
              >
                <span
                  className={
                    axis === "width"
                      ? "h-touch w-1 rounded-pill"
                      : "h-1 w-touch rounded-pill"
                  }
                />
              </div>
            ))}
            <div
              className="tg-handle tg-edge-corner"
              aria-hidden="true"
              onPointerDown={(event) => onPointerDown(event, "corner")}
            />
          </>
        )}
      </div>
    </div>
  );
}
