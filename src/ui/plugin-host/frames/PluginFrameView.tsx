import type { FrameConnection } from "@/plugin-host/frames/frame-connection-types";
import { frameUrl } from "@/plugin-host/frames/frame-url";
import type { FrameControl } from "@/plugin-host/frames/foreign-views";
import type { FrameFit } from "@/plugin-host/frames/slot-fit";
import { kit } from "@/components/kit-looks";
/**
 * One plugin view in a sandboxed frame. The frame gets an opaque origin
 * (sandbox="allow-scripts" only), loads from the plugin's own asset folder
 * and talks to the shell through a checked port. Props cross as data, with
 * functions passed by reference.
 */

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { setForeignAnchor } from "./foreign-anchors";
import { FRAME_ALLOW, FRAME_ALLOW_FOCUS } from "./frame-allow";
import { lastSize, rememberSize, sizeKey } from "./frame-sizes";
import { type EditingWidth } from "@/components/surface/surface-scope";
import { connectFrame } from "./frame-connection";
import { LoadingState } from "@/components/loading-state";
import { FrameNotResponding } from "./FrameNotResponding";
import {
  coveringStyle,
  drawsNothing,
  frameSize,
  useCoverRect,
  useLoadingCover,
  useAssetVersion,
  usePlacedProps,
  useSendProps,
  useViewport,
  whileEmpty,
  type Size,
} from "./frame-view-hooks";

/** Longest the spinner stays up after the frame started. */
const SHOWN_GRACE_MS = 2_000;

interface PluginFrameViewProps {
  pluginId: string;
  frameKey: string;
  fit: FrameFit;
  /** Lets the page behind show through, for overlays. */
  transparent?: boolean;
  /** Fields take the sidebar's color. Defaults to `transparent`. */
  onSidebar?: boolean;
  props: Record<string, unknown>;
  /** Shown in the shell while the view draws nothing, for inline fit. */
  fallback?: ReactNode;
  className?: string;
  style?: CSSProperties;
  /**
   * The view sits over another plugin's frame: Tab past its ends and wheel
   * moves it can't use are reported instead of kept.
   */
  edge?: boolean;
  /** Every event the view sends, after the frame's own handling. */
  onFrameEvent?: (name: string, data: unknown) => void;
  controlRef?: (control: FrameControl | null) => void;
}

export const SANDBOX = "allow-scripts";

interface Parked {
  sig: string;
  connection: FrameConnection;
  timer: ReturnType<typeof setInterval>;
}

// Suspense and strict mode run a view's layout effects again on the same,
// still loaded frame, which never says hello twice. The connection waits
// here until the effect comes back or the frame leaves the page.
const parked = new WeakMap<HTMLIFrameElement, Parked>();

function takeParked(element: HTMLIFrameElement): Parked | undefined {
  const kept = parked.get(element);
  if (!kept) return undefined;
  parked.delete(element);
  clearInterval(kept.timer);
  return kept;
}

function keepAlive(
  element: HTMLIFrameElement,
  sig: string,
  next: FrameConnection,
  controlRef: PluginFrameViewProps["controlRef"],
  current: { current: FrameConnection | null },
): () => void {
  controlRef?.({
    focusEdge: (at) => {
      element.focus();
      next.port?.emit("focusEdge", at === "last" ? "last" : "first");
    },
  });
  return () => {
    controlRef?.(null);
    current.current = null;
    if (!element.isConnected) {
      next.close();
      return;
    }
    const sweep = () => {
      if (element.isConnected || parked.get(element)?.connection !== next) {
        return;
      }
      takeParked(element);
      next.close();
    };
    parked.set(element, {
      sig,
      connection: next,
      timer: setInterval(sweep, 1000),
    });
    // An unmount has removed the frame by the time this runs.
    queueMicrotask(sweep);
  };
}

function viewUrl(
  pluginId: string,
  key: string,
  version: string,
  look: {
    fit: FrameFit;
    seeThrough: boolean;
    edge?: boolean;
    loads: boolean;
    onSidebar?: boolean;
  },
): string {
  const { fit } = look;
  const flag = (on: boolean | undefined) => (on ? "1" : undefined);
  return frameUrl(pluginId, {
    role: "view",
    key,
    fit: fit === "fill" || fit === "overlay" ? "fill" : "content",
    inline: flag(fit === "inline"),
    bar: flag(fit === "bar"),
    bg: look.seeThrough ? "none" : undefined,
    drawn: flag(fit === "overlay"),
    edge: flag(look.edge),
    spin: look.loads ? "host" : undefined,
    // A see-through view lies on the sidebar, which its fields match.
    on: look.onSidebar ? "sidebar" : undefined,
    v: version || undefined,
  });
}

/** The box around a full size view, with what covers it while it loads. */
function FullSizeFrame({
  wrap,
  anchor,
  ready,
  scrollHeight,
  cover,
  children,
}: {
  wrap: RefObject<HTMLDivElement | null>;
  anchor: RefObject<HTMLDivElement | null>;
  ready: boolean;
  /** How tall the view is when the shell scrolls it, else null. */
  scrollHeight: number | null;
  cover: ReactNode;
  children: ReactNode;
}) {
  const scrolls = scrollHeight !== null;
  return (
    <div
      ref={wrap}
      className="relative flex h-full min-h-0 w-full flex-1 flex-col"
      style={
        scrolls
          ? { display: "block", overflowX: "hidden", overflowY: "auto" }
          : undefined
      }
      data-frame-loading={ready ? undefined : ""}
      data-shell-scroll={scrolls ? "" : undefined}
    >
      {children}
      <div
        ref={anchor}
        data-foreign-anchor=""
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: "100%",
          height: scrolls ? `${scrollHeight}px` : "100%",
          pointerEvents: "none",
        }}
      />
      {cover}
    </div>
  );
}

export function PluginFrameView({
  pluginId,
  frameKey,
  fit,
  transparent,
  onSidebar = transparent,
  props,
  fallback,
  className,
  style,
  edge,
  onFrameEvent,
  controlRef,
}: PluginFrameViewProps) {
  const overlay = fit === "overlay";
  // Buttons and badges sit inside the owner's bar or row, so its color shows.
  const seeThrough =
    !!transparent || overlay || fit === "inline" || fit === "bar";
  const [fieldLabels, setFieldLabels] = useState("");
  const [drawn, setDrawn] = useState(!overlay);
  const eventRef = useRef(onFrameEvent);
  eventRef.current = onFrameEvent;
  const iframe = useRef<HTMLIFrameElement>(null);
  const connection = useRef<FrameConnection | null>(null);
  const remembered = sizeKey(pluginId, frameKey, props);
  const rememberedRef = useRef(remembered);
  rememberedRef.current = remembered;
  const [size, setSize] = useState<Size | null>(() => lastSize(remembered));
  const [ready, setReady] = useState(false);
  // The view asked the shell to scroll it (useShellScroll).
  const [shellScroll, setShellScroll] = useState(false);
  // An inline view is open in a content sized view: it covers the surface.
  const [cover, setCover] = useState<EditingWidth>(false);
  const coverRef = useRef(false);
  const coverRect = useCoverRect(cover);
  const wrap = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  // First paint, which comes a little after ready.
  const [shown, setShown] = useState(false);
  const stable = usePlacedProps(props);
  const stableRef = useRef(stable);
  stableRef.current = stable;
  const forgetProps = useSendProps(connection, ready, stable);
  const version = useAssetVersion(pluginId);

  // A see-through fill view (a rail panel on the sidebar color) still
  // shows the spinner, just without a background of its own.
  const loads = fit === "fill" && !className && !style;
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const loadsRef = useRef(loads);
  loadsRef.current = loads;
  const src = useMemo(
    () =>
      viewUrl(pluginId, frameKey, version, {
        fit,
        seeThrough,
        edge,
        loads,
        onSidebar,
      }),
    [pluginId, frameKey, fit, seeThrough, edge, loads, onSidebar, version],
  );

  useLayoutEffect(() => {
    const element = iframe.current;
    if (!element) return;
    const sig = `${pluginId}
${frameKey}
${src}`;
    const kept = takeParked(element);
    if (kept?.sig === sig) {
      connection.current = kept.connection;
      return keepAlive(element, sig, kept.connection, controlRef, connection);
    }
    kept?.connection.close();
    setReady(false);
    setShown(false);
    setShellScroll(false);
    setCover(false);
    coverRef.current = false;
    forgetProps();
    const next = connectFrame(element, pluginId, "view", frameKey, {
      getProps: () => stableRef.current,
      onReady: () => setReady(true),
      onEvent: (name, data) => {
        if (name === "shown") {
          setShown(true);
          return;
        }
        if (name === "shellScroll") {
          // Only a full size tab view has a box of its own to scroll.
          if (loadsRef.current) {
            setShellScroll((data as { on?: unknown } | null)?.on === true);
          }
          return;
        }
        if (name === "cover") {
          if (fitRef.current === "content" || fitRef.current === "inline") {
            const width = (data as { width?: unknown } | null)?.width;
            const next = width === "wide" ? "wide" : width === true;
            coverRef.current = !!next;
            setCover(next);
          }
          return;
        }
        if (name === "fieldLabels" && frameKey.startsWith("hostSection:")) {
          if (typeof data === "string") setFieldLabels(data.slice(0, 32000));
          return;
        }
        if (name === "drawn") {
          setDrawn((data as { drawn?: unknown } | null)?.drawn === true);
          eventRef.current?.(name, data);
          return;
        }
        if (name !== "size") {
          eventRef.current?.(name, data);
          return;
        }
        // A covering view reports the surface's size, not its own.
        if (coverRef.current) return;
        if (!data || typeof data !== "object") return;
        const { width, height } = data as { width?: unknown; height?: unknown };
        if (typeof width !== "number" || typeof height !== "number") return;
        const next = {
          width: Math.max(0, Math.min(width, 10_000)),
          height: Math.max(0, Math.min(height, 20_000)),
        };
        setSize(next);
        rememberSize(rememberedRef.current, next);
        eventRef.current?.(name, next);
      },
    });
    connection.current = next;
    return keepAlive(element, sig, next, controlRef, connection);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- controlRef is read once per frame
  }, [pluginId, frameKey, src]);

  // The layer for other plugins' parts sits next to the frame from the
  // start, so it never moves when the view starts or stops shell scrolling.
  useLayoutEffect(() => {
    const element = iframe.current;
    const box = anchor.current;
    if (!element || !box) return;
    setForeignAnchor(element, box);
    return () => setForeignAnchor(element, null);
  }, [loads]);

  const viewport = useViewport(shellScroll, ready, wrap, connection);

  // A view placed in another plugin's page tells it the size it had last
  // time right away, so the page lays out once instead of as it loads.
  useLayoutEffect(() => {
    const known = lastSize(rememberedRef.current);
    if (known && fit !== "fill" && fit !== "overlay") {
      eventRef.current?.("size", known);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per view
  }, [pluginId, frameKey]);

  // No background frame here: a call into the plugin's code starts it.

  useEffect(() => {
    if (!ready || shown) return;
    // A frame that never says so still gets uncovered.
    const timer = setTimeout(() => setShown(true), SHOWN_GRACE_MS);
    return () => clearTimeout(timer);
  }, [ready, shown]);
  useEffect(() => {
    if (ready && shown) eventRef.current?.("shown", null);
  }, [ready, shown]);
  // Covers the frame until it painted, so there is one spinner, not a
  // blank gap and then the frame's own.
  const { loading, restart } = useLoadingCover(loads, ready, !ready || !shown);

  const reloadFrame = () => {
    const frame = iframe.current;
    restart();
    if (!frame) return;
    // The same URL with a hash would only scroll, so load a blank page first
    // and wait for it: Firefox and Safari drop it when the next URL is early.
    frame.addEventListener(
      "load",
      () => {
        if (iframe.current === frame) frame.src = src;
      },
      { once: true },
    );
    frame.src = "about:blank";
  };

  useEffect(() => {
    if (!import.meta.env.DEV || ready) return;
    const timer = setTimeout(() => {
      console.warn(`[frame] ${pluginId}:${frameKey} never reported ready`);
    }, 15_000);
    return () => clearTimeout(timer);
  }, [ready, pluginId, frameKey]);

  const scrollHeight = shellScroll
    ? Math.max(size?.height ?? 0, viewport)
    : null;
  const empty = drawsNothing(fit, size);

  const frame = (
    <iframe
      ref={iframe}
      src={src}
      sandbox={SANDBOX}
      referrerPolicy="no-referrer"
      allow={fit === "fill" ? FRAME_ALLOW_FOCUS : FRAME_ALLOW}
      title={pluginId}
      data-plugin-frame={pluginId}
      data-frame-tab={
        fit === "fill" && frameKey.startsWith("tab:") ? "" : undefined
      }
      className={className}
      // No inline border: the base styles already zero it, and an owner's
      // divider classes can then draw one.
      style={{
        display: "block",
        background: "transparent",
        ...frameSize(fit, size, scrollHeight),
        ...whileEmpty(empty && fallback !== undefined, overlay && !drawn),
        ...style,
        ...coveringStyle(coverRect),
      }}
    />
  );
  if (loads) {
    const cover =
      loading === "stuck" ? (
        <FrameNotResponding pluginId={pluginId} onReload={reloadFrame} />
      ) : loading === "slow" ? (
        <LoadingState
          className={`absolute inset-0 ${transparent ? "" : kit.content}`}
        />
      ) : null;
    return (
      <FullSizeFrame
        wrap={wrap}
        anchor={anchor}
        ready={ready}
        scrollHeight={scrollHeight}
        cover={cover}
      >
        {frame}
      </FullSizeFrame>
    );
  }
  // One shape always, so covering never remounts the frame. The spacer keeps
  // the page from jumping while the frame is lifted out of it.
  return (
    <>
      {fieldLabels && <span hidden>{fieldLabels}</span>}
      {empty && fallback}
      {coverRect && size && fit === "content" && (
        <div aria-hidden style={{ height: `${size.height}px` }} />
      )}
      {frame}
    </>
  );
}
