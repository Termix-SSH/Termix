import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  MoveToBottomIcon,
  MoveToEndIcon,
  MoveToStartIcon,
  XIcon,
} from "@/components/icons";
import { ButtonGroup, IconButton } from "@/components/button";
import { Pane } from "@/components/pane";
import { Select } from "@/components/select";
import { SplitHandle } from "@/components/split-handle";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { hostToSSHHost } from "@/lib/host-to-ssh-host";
import type { Tab } from "@/types/ui-types";
import {
  arrangeCompanions,
  companionApplies,
  companionKey,
  patchCompanionState,
  resolveCompanionLayout,
  useCompanionDefs,
  useCompanionLayoutDefs,
  useCompanionState,
  type CompanionDef,
  type CompanionDefaults,
  type CompanionSide,
} from "@/registry/companion-registry";

const DEFAULT_BOTTOM_SIZE = 280;
const MIN_SIZE = 200;
/** With more lists than this their buttons no longer fit side by side. */
const MAX_LIST_BUTTONS = 3;

function DefaultsReader({
  def,
  onValue,
}: {
  def: CompanionDef;
  onValue: (id: string, value: CompanionDefaults) => void;
}) {
  const Reader = def.Defaults;
  const report = useCallback(
    (value: CompanionDefaults) => onValue(def.id, value),
    [def.id, onValue],
  );
  return Reader ? <Reader onValue={report} /> : null;
}

function sideIcon(side: CompanionSide) {
  if (side === "left") return MoveToStartIcon;
  if (side === "bottom") return MoveToBottomIcon;
  return MoveToEndIcon;
}

/**
 * Puts a pane beside a tab for the companions that apply to it. The tab keeps
 * its place in the tree, so opening or closing a companion never remounts it.
 */
export const TerminalSideList = memo(function TerminalSideList({
  tab,
  isVisible,
  children,
}: {
  tab: Tab;
  isVisible: boolean;
  children: ReactNode;
}) {
  const defs = useCompanionDefs();
  const layoutDefs = useCompanionLayoutDefs();
  const applicable = useMemo(
    () =>
      arrangeCompanions(
        defs.filter((def) => companionApplies(def, tab)),
        resolveCompanionLayout(tab.type, tab.host).order,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only tab.type and tab.host decide what applies
    [defs, layoutDefs, tab.type, tab.host],
  );
  return (
    <CompanionLayout tab={tab} defs={applicable} isVisible={isVisible}>
      {children}
    </CompanionLayout>
  );
});

function CompanionLayout({
  tab,
  defs,
  isVisible,
  children,
}: {
  tab: Tab;
  defs: CompanionDef[];
  isVisible: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const key = companionKey(tab);
  const state = useCompanionState(key);
  const [defaults, setDefaults] = useState<Record<string, CompanionDefaults>>(
    {},
  );
  // The size while a drag runs; it is saved once the drag ends.
  const [dragSize, setDragSize] = useState<number | null>(null);
  const drag = useRef<{ size: number; max: number } | null>(null);
  // A companion stays mounted once opened, so it keeps its place and session.
  const [mounted, setMounted] = useState<Set<string>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);

  const onDefaults = useCallback((id: string, value: CompanionDefaults) => {
    setDefaults((prev) => {
      const old = prev[id];
      if (
        old &&
        old.open === value.open &&
        old.side === value.side &&
        old.size === value.size &&
        old.edgeButton === value.edgeButton
      ) {
        return prev;
      }
      return { ...prev, [id]: value };
    });
  }, []);

  // The first time a tab shows, a companion can open itself.
  useEffect(() => {
    if (state.seen || !isVisible) return;
    const ready = defs.every(
      (def) => !def.Defaults || defaults[def.id] !== undefined,
    );
    if (!ready) return;
    const auto = defs.find((def) => defaults[def.id]?.open);
    if (auto) patchCompanionState(key, { seen: true, openId: auto.id });
  }, [state.seen, isVisible, defs, defaults, key]);

  const active = defs.find((def) => def.id === state.openId) ?? null;
  useEffect(() => {
    if (!active) return;
    setMounted((prev) =>
      prev.has(active.id) ? prev : new Set(prev).add(active.id),
    );
  }, [active]);

  const activeDefaults = active ? defaults[active.id] : undefined;
  const layout = useMemo(
    () => resolveCompanionLayout(tab.type, tab.host),
    [tab.type, tab.host],
  );
  const side: CompanionSide = isMobile
    ? "bottom"
    : (state.side ?? layout.side ?? activeDefaults?.side ?? "right");
  // One size for every list, so switching lists never jumps the width.
  const sharedSize = defs
    .map((def) => defaults[def.id]?.size)
    .find((size) => size !== undefined);
  const baseSize =
    state.size ??
    sharedSize ??
    (side === "bottom" ? DEFAULT_BOTTOM_SIZE : undefined);

  const show = (id: string) =>
    patchCompanionState(key, { openId: id, seen: true });
  const lists = defs.map((item) => ({
    value: item.id,
    label: item.titleKey ? t(item.titleKey) : item.id,
  }));
  const setSide = useCallback(
    (next: CompanionSide) => patchCompanionState(key, { side: next }),
    [key],
  );
  const close = useCallback(
    () => patchCompanionState(key, { openId: null }),
    [key],
  );

  const startResize = () => {
    const root = rootRef.current;
    const pane = root?.querySelector<HTMLElement>("[data-side-list-open]");
    if (!root || !pane) return;
    const outer = root.getBoundingClientRect();
    const box = pane.getBoundingClientRect();
    const tall = side === "bottom";
    drag.current = {
      size: tall ? box.height : box.width,
      max: Math.max(MIN_SIZE, (tall ? outer.height : outer.width) - MIN_SIZE),
    };
  };
  const sizeOf = (d: { size: number; max: number }) =>
    Math.round(Math.min(d.max, Math.max(MIN_SIZE, d.size)));
  const resize = (delta: number) => {
    if (!drag.current) startResize();
    const d = drag.current;
    if (!d) return;
    d.size += side === "left" ? delta : -delta;
    setDragSize(sizeOf(d));
  };
  const endResize = () => {
    const d = drag.current;
    drag.current = null;
    setDragSize(null);
    if (d) patchCompanionState(key, { size: sizeOf(d) });
  };

  const getHandle = useCallback(
    () => (tab.terminalRef?.current as Record<string, unknown> | null) ?? null,
    [tab.terminalRef],
  );
  const sshHost = useMemo(
    () =>
      tab.host
        ? (hostToSSHHost(tab.host) as unknown as Record<string, unknown>)
        : undefined,
    [tab.host],
  );

  const vertical = side === "bottom";
  const clamped = dragSize ?? baseSize;
  const paneStyle = isMobile
    ? { height: "50%" }
    : vertical
      ? { height: clamped }
      : // In a narrow split pane the tab itself keeps half.
        { width: clamped, maxWidth: dragSize ? undefined : "50%" };
  const SideIcon = sideIcon(side);

  return (
    <div className="flex h-full w-full min-h-0 min-w-0">
      {defs.map((def) =>
        def.Defaults ? (
          <DefaultsReader key={def.id} def={def} onValue={onDefaults} />
        ) : null,
      )}
      <div
        ref={rootRef}
        className={cn(
          "relative flex flex-1 min-h-0 min-w-0",
          vertical
            ? "flex-col"
            : side === "left"
              ? "flex-row-reverse"
              : "flex-row",
        )}
      >
        <Pane
          edge={active && side === "left" ? "start" : "none"}
          className="relative flex-1"
        >
          {children}
        </Pane>
        {defs.map((def) => {
          if (!mounted.has(def.id)) return null;
          const open = active?.id === def.id;
          const Component = def.component;

          return (
            <Pane
              key={def.id}
              data-side-list-open={open || undefined}
              edge={vertical ? "top" : side === "right" ? "start" : "none"}
              className={cn(
                "relative shrink-0 flex-col",
                open ? "flex" : "hidden",
                !vertical && "w-side-list",
              )}
              style={paneStyle}
            >
              {!isMobile && open && (
                <SplitHandle
                  orientation={vertical ? "horizontal" : "vertical"}
                  label={t("companion.resize")}
                  title={t("companion.resizeHint")}
                  onResizeStart={startResize}
                  onResize={resize}
                  onResizeEnd={endResize}
                  onDoubleClick={() =>
                    patchCompanionState(key, { size: undefined })
                  }
                  className={
                    side === "left" ? "inset-s-auto -inset-e-1" : undefined
                  }
                />
              )}
              <div className="flex items-center gap-1 h-tool-row px-2 flex-shrink-0 pointer-coarse:h-auto pointer-coarse:py-1">
                <div className="min-w-0 flex-1 overflow-x-auto">
                  {defs.length > MAX_LIST_BUTTONS ? (
                    <Select
                      aria-label={t("companion.switch")}
                      value={def.id}
                      onValueChange={show}
                      options={lists}
                    />
                  ) : (
                    <ButtonGroup
                      label={t("companion.switch")}
                      className="min-w-full [&>*]:grow"
                      value={def.id}
                      onChange={show}
                      items={lists}
                    />
                  )}
                </div>
                {!isMobile && (
                  <IconButton
                    label={t("companion.moveSide")}
                    onClick={() => setSide(side === "right" ? "left" : "right")}
                  >
                    <SideIcon />
                  </IconButton>
                )}
                <IconButton label={t("companion.close")} onClick={close}>
                  <XIcon />
                </IconButton>
              </div>
              <Pane edge="top" className="flex-1 overflow-hidden">
                <SurfaceScope className="h-full">
                  <Component
                    tab={tab}
                    host={tab.host}
                    sshHost={sshHost}
                    getHandle={getHandle}
                    side={side}
                    isVisible={isVisible && open}
                    close={close}
                    setSide={setSide}
                  />
                </SurfaceScope>
              </Pane>
            </Pane>
          );
        })}
      </div>
    </div>
  );
}
