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
import { Pane } from "@/components/pane";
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
} from "./terminal-side-list";

import { kit } from "@/components/kit-looks";
const DEFAULT_BOTTOM_SIZE = 280;
const MIN_SIZE = 200;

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
    // tab.host and tab.type decide it
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  const [dragging, setDragging] = useState(false);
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
  const baseSize =
    state.size ??
    activeDefaults?.size ??
    (side === "bottom" ? DEFAULT_BOTTOM_SIZE : undefined);

  const setSide = useCallback(
    (next: CompanionSide) => patchCompanionState(key, { side: next }),
    [key],
  );
  const close = useCallback(
    () => patchCompanionState(key, { openId: null }),
    [key],
  );

  const dragCleanupRef = useRef<((commit?: boolean) => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.(false);
    };
  }, []);

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const root = rootRef.current;
    if (!root) return;
    dragCleanupRef.current?.(false);
    const rect = root.getBoundingClientRect();
    const total = side === "bottom" ? rect.height : rect.width;
    const max = Math.max(MIN_SIZE, total - MIN_SIZE);
    setDragging(true);
    let active = true;
    const move = (e: MouseEvent) => {
      const raw =
        side === "right"
          ? rect.right - e.clientX
          : side === "left"
            ? e.clientX - rect.left
            : rect.bottom - e.clientY;
      patchCompanionState(key, {
        size: Math.round(Math.min(max, Math.max(MIN_SIZE, raw))),
      });
    };
    const cleanup = (commit = true) => {
      if (!active) return;
      active = false;
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", onEnd);
      window.removeEventListener("blur", onEnd);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
      if (commit) setDragging(false);
    };
    const onEnd = () => cleanup(true);
    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", onEnd);
    window.addEventListener("blur", onEnd);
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
  const clamped = baseSize;
  const paneStyle = isMobile
    ? { height: "50%" }
    : vertical
      ? { height: clamped }
      : { width: clamped };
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
          edge={active && side === "left" ? "left" : "none"}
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
              edge={vertical ? "top" : side === "right" ? "left" : "none"}
              className={cn(
                "relative shrink-0 flex-col",
                open ? "flex" : "hidden",
                !vertical && "w-side-list",
                isMobile && "absolute inset-x-0 bottom-0 z-20",
              )}
              style={paneStyle}
            >
              {!isMobile && (
                <div
                  role="separator"
                  aria-label={t("companion.resize")}
                  onMouseDown={startResize}
                  className={cn(
                    "absolute z-10",
                    vertical
                      ? "inset-x-0 -top-1 h-2 cursor-row-resize"
                      : side === "left"
                        ? "inset-y-0 -right-1 w-2 cursor-col-resize"
                        : "inset-y-0 -left-1 w-2 cursor-col-resize",
                    dragging && kit.hoverFill,
                  )}
                />
              )}
              <div className="flex items-center gap-1 h-tool-row px-2 flex-shrink-0">
                <div
                  role="tablist"
                  className="flex min-w-0 flex-1 overflow-x-auto"
                >
                  {defs.map((item) => (
                    <button
                      type="button"
                      role="tab"
                      key={item.id}
                      aria-selected={def.id === item.id}
                      className={`shrink-0 whitespace-nowrap px-1 text-small ${kit.ariaSelectedHover}`}
                      onClick={() =>
                        patchCompanionState(key, {
                          openId: item.id,
                          seen: true,
                        })
                      }
                    >
                      {item.titleKey ? t(item.titleKey) : item.id}
                    </button>
                  ))}
                </div>
                {!isMobile && (
                  <button
                    type="button"
                    className="p-1 text-fg-dim hover:text-fg"
                    title={t("companion.moveSide")}
                    onClick={() => setSide(side === "right" ? "left" : "right")}
                  >
                    <SideIcon className="size-icon" />
                  </button>
                )}
                <button
                  type="button"
                  className="p-1 text-fg-dim hover:text-fg"
                  title={t("companion.close")}
                  onClick={close}
                >
                  <XIcon className="size-icon" />
                </button>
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
