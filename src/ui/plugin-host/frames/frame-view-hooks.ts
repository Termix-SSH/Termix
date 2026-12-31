/** The parts of PluginFrameView that size it, cover it and feed it props. */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { useInCard } from "@/components/card-context";
import type { EditingWidth } from "@/components/surface/surface-scope";
import {
  useSurfaceClose,
  useSurfaceCover,
  useSurfaceKind,
} from "@/components/surface/surface-hooks";
import { usePluginStore } from "@/registry/plugin-store";
import { useStableProps } from "@/plugin-frame/stable-props";
import type { FrameConnection } from "./frame-connection-types";
import type { FrameFit } from "./slot-fit";

/** A full size view still loading after this long shows a spinner. */
const LOADING_DELAY_MS = 300;
/** A full size view that has not started by now is called stuck. */
const STUCK_MS = 20_000;

export type Size = { width: number; height: number };
type Connection = RefObject<FrameConnection | null>;

export function useAssetVersion(pluginId: string): string {
  return usePluginStore().records.get(pluginId)?.summary.assetVersion ?? "";
}

/**
 * The props with the layout context a plugin component reads, which can't
 * cross by itself. A view inside a card draws no second box.
 */
export function usePlacedProps(props: Record<string, unknown>) {
  const seamless = useInCard();
  const surfaceKind = useSurfaceKind();
  const surfaceClose = useSurfaceClose();
  const placed = useMemo(
    () => ({
      ...props,
      __place: {
        // A tile in the frame that placed this view counts too.
        seamless:
          seamless ||
          (props.__place as { seamless?: unknown } | undefined)?.seamless ===
            true,
        surfaceKind,
      },
      __surfaceClose: surfaceClose ?? undefined,
    }),
    [props, seamless, surfaceKind, surfaceClose],
  );
  return useStableProps(placed);
}

/**
 * Sends the props once the frame is up, and again whenever they change.
 * Returns a function that makes the next frame get them afresh.
 */
export function useSendProps(
  connection: Connection,
  ready: boolean,
  props: Record<string, unknown>,
): () => void {
  const lastSent = useRef<string | null>(null);
  useEffect(() => {
    const port = connection.current?.port;
    if (!ready || !port) return;
    let signature: string | null = null;
    try {
      signature = JSON.stringify(props, (_key, value) =>
        typeof value === "function" ? "[fn]" : value,
      );
    } catch {
      signature = null;
    }
    if (signature !== null && signature === lastSent.current) return;
    lastSent.current = signature;
    port.emit("props", props);
  }, [connection, ready, props]);
  return useCallback(() => {
    lastSent.current = null;
  }, []);
}

/** The box of the surface while a view covers it, or the window outside one. */
export function useCoverRect(cover: EditingWidth): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const surfaceCover = useSurfaceCover();
  const coverId = useId();
  useLayoutEffect(() => {
    if (!cover || !surfaceCover) return;
    surfaceCover.openView(coverId);
    return () => surfaceCover.closeView(coverId);
  }, [cover, surfaceCover, coverId]);

  const target = surfaceCover?.overlay ?? null;
  useLayoutEffect(() => {
    if (!cover) {
      setRect(null);
      return;
    }
    const measure = () =>
      setRect(
        target
          ? target.getBoundingClientRect()
          : new DOMRect(0, 0, window.innerWidth, window.innerHeight),
      );
    measure();
    window.addEventListener("resize", measure);
    const observer =
      target && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    if (target) observer?.observe(target);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [cover, target]);
  return rect;
}

/** A shell scrolled view lays out at least as tall as the box it scrolls in. */
export function useViewport(
  shellScroll: boolean,
  ready: boolean,
  wrap: RefObject<HTMLElement | null>,
  connection: Connection,
): number {
  const [viewport, setViewport] = useState(0);
  useEffect(() => {
    const box = wrap.current;
    if (!shellScroll || !box) return;
    const report = () => {
      const height = box.clientHeight;
      setViewport(height);
      connection.current?.port?.emit("viewport", { height });
    };
    report();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report);
    observer.observe(box);
    return () => observer.disconnect();
  }, [shellScroll, ready, wrap, connection]);
  return viewport;
}

/** What lies over a full size view: a spinner, or the way to reload it. */
export function useLoadingCover(
  loads: boolean,
  ready: boolean,
  waiting: boolean,
): { loading: "slow" | "stuck" | null; restart: () => void } {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loads || !waiting) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [loads, waiting]);

  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!loads || ready) {
      setStuck(false);
      return;
    }
    const timer = setTimeout(() => setStuck(true), STUCK_MS);
    return () => clearTimeout(timer);
  }, [loads, ready, stuck]);

  return {
    loading: stuck ? "stuck" : slow && waiting ? "slow" : null,
    restart: () => setStuck(false),
  };
}

/** The iframe's own box, by how its place wants it. */
export function frameSize(
  fit: FrameFit,
  size: Size | null,
  scrollHeight: number | null,
): CSSProperties {
  if (scrollHeight !== null) {
    return { width: "100%", height: `${scrollHeight}px`, flex: "none" };
  }
  switch (fit) {
    case "fill":
    case "overlay":
      return { width: "100%", height: "100%", flex: "1 1 auto", minHeight: 0 };
    case "inline":
      return {
        width: size ? `${size.width}px` : 0,
        height: size ? `${size.height}px` : 0,
      };
    case "bar":
      return { width: size ? `${size.width}px` : 0, height: "100%" };
    default:
      return { width: "100%", height: size ? `${size.height}px` : 0 };
  }
}

/** True for a button or badge that has nothing to show right now. */
export function drawsNothing(fit: FrameFit, size: Size | null): boolean {
  if (fit === "inline") return !size || size.width === 0 || size.height === 0;
  return fit === "bar" && (!size || size.width === 0);
}

/**
 * An empty inline view leaves the row alone: no width, no gap, and the
 * owner's fallback in its place.
 */
export function whileEmpty(
  replaced: boolean,
  undrawn: boolean,
): CSSProperties | null {
  if (replaced) return { position: "absolute", pointerEvents: "none" };
  return undrawn ? { pointerEvents: "none", visibility: "hidden" } : null;
}

export function coveringStyle(rect: DOMRect | null): CSSProperties | null {
  if (!rect) return null;
  return {
    position: "fixed",
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    zIndex: 41,
    visibility: "visible",
    pointerEvents: "auto",
  };
}
