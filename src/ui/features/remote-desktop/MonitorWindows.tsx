import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ScreenFullIcon } from "@/components/icons";
import { ActionRow, Pane } from "@/components/pane";
import {
  useMonitorWindows,
  type MonitorWindow,
  type MonitorWindows,
} from "./monitor-windows.ts";

/** Gives a window the look of this one, also when the theme changes. */
function followLook(target: Window): () => void {
  const from = document.documentElement;
  const to = target.document.documentElement;
  const copy = () => {
    for (const name of to.getAttributeNames()) {
      if (!from.hasAttribute(name)) to.removeAttribute(name);
    }
    for (const { name, value } of Array.from(from.attributes)) {
      to.setAttribute(name, value);
    }
    target.document.body.className = document.body.className;
  };
  let links: HTMLLinkElement[] = [];
  const styles = () => {
    const old = links;
    links = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
      (link) => {
        const own = target.document.importNode(link);
        // The new window has no address of its own to count from.
        own.href = link.href;
        return own;
      },
    );
    target.document.head.append(...links);
    for (const link of old) link.remove();
    // Style tags are adopted sheets here (strict-csp.ts), and a sheet only
    // works in the document that made it.
    const { CSSStyleSheet: Sheet } = target as Window & typeof globalThis;
    target.document.adoptedStyleSheets = document.adoptedStyleSheets.map(
      (sheet) => {
        const own = new Sheet();
        own.replaceSync(
          Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n"),
        );
        return own;
      },
    );
  };
  copy();
  styles();
  const look = new MutationObserver(copy);
  look.observe(from, { attributes: true });
  const sheets = new MutationObserver(styles);
  sheets.observe(document.head, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return () => {
    look.disconnect();
    sheets.disconnect();
  };
}

/** Draws a window's part of the picture whenever it changed. */
function drawPart(
  monitors: MonitorWindows,
  id: number,
  area: HTMLElement,
  canvas: HTMLCanvasElement,
  onShown: (shown: boolean) => void,
): () => void {
  const target = area.ownerDocument.defaultView!;
  const context = canvas.getContext("2d");
  let last = "";
  let frame = target.requestAnimationFrame(function draw() {
    frame = target.requestAnimationFrame(draw);
    const display = monitors.session()?.getDisplay();
    const region = monitors.region(id);
    onShown(!!region);
    if (!display || !region || !context) {
      last = "";
      return;
    }
    const { cursorX, cursorY, cursorHotspotX, cursorHotspotY } = display;
    const scale = Math.min(
      area.clientWidth / region.width,
      area.clientHeight / region.height,
    );
    const now = [
      ...[region.x, region.y, region.width, region.height, scale],
      ...[cursorX, cursorY, cursorHotspotX, cursorHotspotY],
    ].join();
    if (now === last && !monitors.isDrawing()) return;
    last = now;
    if (canvas.width !== region.width) canvas.width = region.width;
    if (canvas.height !== region.height) canvas.height = region.height;
    canvas.style.width = `${region.width * scale}px`;
    canvas.style.height = `${region.height * scale}px`;
    const { x, y, width, height } = region;
    context.drawImage(
      display.getDefaultLayer().getCanvas(),
      ...([x, y, width, height, 0, 0, width, height] as const),
    );
    const cursor = display.getCursorLayer();
    if (cursor.width > 0 && cursor.height > 0) {
      context.drawImage(
        cursor.getCanvas(),
        ...([0, 0, cursor.width, cursor.height] as const),
        cursorX - cursorHotspotX - x,
        cursorY - cursorHotspotY - y,
        cursor.width,
        cursor.height,
      );
    }
  });
  return () => target.cancelAnimationFrame(frame);
}

function MonitorPicture({
  monitors,
  shown,
  number,
  connected,
  hint,
}: {
  monitors: MonitorWindows;
  shown: MonitorWindow;
  number: number;
  connected: boolean;
  /** Say how to get the window to the other screen. */
  hint: boolean;
}) {
  const { t } = useTranslation();
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hasPicture, setHasPicture] = useState(false);
  const { id, window: target } = shown;

  useEffect(() => followLook(target), [target]);
  useEffect(() => {
    const area = areaRef.current!;
    monitors.show(id, area);
    const stop = drawPart(
      monitors,
      id,
      area,
      canvasRef.current!,
      setHasPicture,
    );
    return () => {
      stop();
      monitors.show(id, null);
    };
  }, [monitors, id]);
  useEffect(() => {
    if (!connected) return;
    return monitors.bindInput(canvasRef.current!, id) ?? undefined;
  }, [monitors, id, connected]);

  const title = `${t("remoteDesktop.toolbar.monitor", { number })} | Termix`;
  useEffect(() => {
    target.document.title = title;
  }, [target, title]);

  return (
    <Pane className="fixed inset-0 flex flex-col">
      <ActionRow
        end={
          <Button
            type="button"
            onClick={() =>
              void areaRef.current?.requestFullscreen?.().catch(() => {})
            }
          >
            <ScreenFullIcon />
            {t("remoteDesktop.toolbar.fullScreen")}
          </Button>
        }
      >
        <span className="truncate text-fg-dim">
          {hint && t("remoteDesktop.monitors.hint")}
        </span>
      </ActionRow>
      <Pane
        ref={areaRef}
        edge="top"
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
      >
        <canvas
          ref={canvasRef}
          className="shrink-0 outline-none"
          style={{
            cursor: "none",
            visibility: hasPicture ? "visible" : "hidden",
          }}
        />
        {!hasPicture && (
          <p className="absolute px-4 text-center text-fg-dim">
            {t(
              connected
                ? "remoteDesktop.monitors.waiting"
                : "remoteDesktop.monitors.noSession",
            )}
          </p>
        )}
      </Pane>
    </Pane>
  );
}

/** The extra monitors' windows. Nothing of it shows in this one. */
export function MonitorWindowViews({ monitors }: { monitors: MonitorWindows }) {
  const { windows, choices, placesWindows } = useMonitorWindows(monitors);
  useEffect(() => {
    const close = () => monitors.closeAll();
    window.addEventListener("pagehide", close);
    return () => window.removeEventListener("pagehide", close);
  }, [monitors]);
  return windows.map((shown, index) =>
    createPortal(
      <MonitorPicture
        monitors={monitors}
        shown={shown}
        number={index + 2}
        connected={choices !== null}
        hint={!placesWindows}
      />,
      shown.window.document.body,
      String(shown.id),
    ),
  );
}
