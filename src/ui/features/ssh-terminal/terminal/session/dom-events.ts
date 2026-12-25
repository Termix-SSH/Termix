import { toast } from "sonner";
import type { TerminalSession } from "./terminal-session";
import { installTouchSelection } from "./touch-selection";
import { confirmPaste, sessionClipboard } from "./clipboard";
import { openFilesAtCwd } from "./session-handle";
import { uploadImage } from "./uploads";
import {
  createTerminalContextMenuHandler,
  getCopyOnSelect,
  getRightClickAction,
} from "../terminal-clipboard";
import { selectedTextToCopy } from "../terminal-clipboard-actions";
import { createTerminalNativePasteHandler } from "../terminal-native-paste";
import { isWholeAltScreenSelected, textForCopy } from "../tmux-full-copy";
import { onSelectionRelease } from "../selection-release";
import { isTabKeyEvent } from "../terminal-key-event";
import { ALL_KEYS } from "../keyboard/kitty-encode";
import {
  createWheelGesture,
  terminalWheelAction,
  tmuxScrollLines,
  wheelHasNothingToScroll,
  wheelPixels,
} from "../terminal-wheel";
import { installTouchWheelCoordinator } from "../touch-wheel-coordinator";
import { loadTouchInputSettings } from "../touch-input-settings-store";
import { layoutDragging, onLayoutDragEnd } from "@/lib/layout-drag";

function tmuxName(s: TerminalSession): string | null | undefined {
  return s.tmuxSessionName ?? s.props.tmuxSession;
}

/** Zoom, fast scroll, tmux history scroll, and no page scroll past the end. */
export function installWheel(s: TerminalSession): () => void {
  const term = s.term;
  if (!term) return () => {};
  let pixels = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const gesture = createWheelGesture();
  term.attachCustomWheelEventHandler((ev) => {
    const config = s.env.config;
    const action = terminalWheelAction(gesture(ev), config);
    if (action === "zoom") {
      s.changeFontSize(ev.deltaY < 0 ? 1 : -1);
      return false;
    }
    if (action === "fast") {
      const lines = Math.round(
        (Math.abs(ev.deltaY) / 100) * (config.fastScrollSensitivity ?? 5),
      );
      term.scrollLines(ev.deltaY > 0 ? lines : -lines);
      ev.preventDefault();
      return false;
    }
    // Over tmux without mouse mode, xterm would send arrow keys to the
    // shell. Ask tmux to scroll its own history instead.
    const name = tmuxName(s);
    if (
      name &&
      name !== "(active)" &&
      term.buffer.active.type === "alternate" &&
      term.modes.mouseTrackingMode === "none"
    ) {
      ev.preventDefault();
      pixels += wheelPixels(ev.deltaY, ev.deltaMode);
      timer ??= setTimeout(() => {
        timer = null;
        const total = pixels;
        pixels = 0;
        if (total === 0) return;
        s.send({
          type: "tmux_scroll",
          data: {
            sessionName: name,
            direction: total < 0 ? "up" : "down",
            lines: tmuxScrollLines(total),
          },
        });
      }, 50);
      return false;
    }
    if (
      wheelHasNothingToScroll(term.buffer.active, term.modes.mouseTrackingMode)
    ) {
      ev.preventDefault();
      return false;
    }
    return true;
  });
  return () => {
    if (timer) clearTimeout(timer);
  };
}

/** Select all inside tmux only reaches the screen; ask tmux for the rest. */
function watchSelection(s: TerminalSession): () => void {
  const term = s.term;
  if (!term) return () => {};
  const sub = term.onSelectionChange(() => {
    const selection = term.getSelection();
    if (s.fullCopy?.selection !== selection) s.fullCopy = null;
    if (
      !selection ||
      s.captureRequest?.selection === selection ||
      s.fullCopy ||
      !isWholeAltScreenSelected(
        term.buffer.active.type,
        term.getSelectionPosition(),
        term.buffer.active.length,
      ) ||
      s.ws?.readyState !== WebSocket.OPEN
    )
      return;
    const id = (s.captureRequest?.id ?? 0) + 1;
    s.captureRequest = { id, selection };
    s.send({
      type: "tmux_capture",
      data: { requestId: id, sessionName: tmuxName(s) },
    });
  });
  return () => sub.dispose();
}

/** Every DOM listener on the terminal box. Returns the undo. */
export function installDomEvents(
  s: TerminalSession,
  element: HTMLElement,
): () => void {
  const term = s.term;
  if (!term) return () => {};
  const clipboard = sessionClipboard(s);
  const undo: Array<() => void> = [];
  const on = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (e: HTMLElementEventMap[K]) => void,
    capture = false,
  ) => {
    element.addEventListener(type, listener, capture);
    undo.push(() => element.removeEventListener(type, listener, capture));
  };

  undo.push(
    installTouchSelection(element, term, (menuAt) => s.set({ menuAt })),
  );
  let pinchDistance = 0;
  function distance(event: TouchEvent) {
    if (event.touches.length !== 2) return 0;
    const [first, second] = Array.from(event.touches);
    return Math.hypot(
      second.clientX - first.clientX,
      second.clientY - first.clientY,
    );
  }
  on("touchstart", (event) => {
    pinchDistance = distance(event);
  });
  on("touchmove", (event) => {
    const current = distance(event);
    if (!current || !pinchDistance) return;
    event.preventDefault();
    const ratio = current / pinchDistance;
    if (ratio > 1.1 || ratio < 1 / 1.1) {
      s.changeFontSize(ratio > 1 ? 1 : -1);
      pinchDistance = current;
    }
  });
  on("touchend", () => {
    pinchDistance = 0;
  });
  on("touchcancel", () => {
    pinchDistance = 0;
  });
  on(
    "contextmenu",
    createTerminalContextMenuHandler(term, clipboard, {
      onCtrlClick: s.props.onOpenFileManager
        ? () => openFilesAtCwd(s)
        : undefined,
      onMenu: (menuAt) => s.set({ menuAt }),
    }),
  );
  undo.push(watchSelection(s));

  on(
    "copy",
    (e) => {
      const selection = term.getSelection();
      const text = textForCopy(s.fullCopy, selection);
      if (text === selection || !e.clipboardData) return;
      e.clipboardData.setData("text/plain", text);
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  undo.push(
    onSelectionRelease(element, (e) => {
      const text = selectedTextToCopy({
        copyOnSelect: getCopyOnSelect(),
        button: e.button,
        selection: textForCopy(s.fullCopy, term.getSelection()),
      });
      if (text) void clipboard.writeTextToClipboard(text);
    }),
  );
  on("auxclick", (e) => {
    if (
      e.button !== 1 ||
      !getCopyOnSelect() ||
      getRightClickAction() === "native"
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    void clipboard.readTextFromClipboard().then((text) => {
      if (text) term.paste(text);
    });
  });
  // Capture before xterm handles paste, so an image does not become empty
  // or doubled input.
  on(
    "paste",
    createTerminalNativePasteHandler(
      (text) =>
        void confirmPaste(s, text).then((ok) => {
          if (ok) term.paste(text);
        }),
      (file) => void uploadImage(s, file, "clipboard"),
    ),
    true,
  );

  // A first drag inside tmux gets a hint about its copy mode.
  let dragging = false;
  on("mousedown", (e) => {
    if (e.button === 0 && s.tmuxSessionName) dragging = true;
  });
  on("mousemove", () => {
    if (!dragging) return;
    dragging = false;
    if (s.tmuxCopyHintShown) return;
    s.tmuxCopyHintShown = true;
    toast.info(s.t("terminal.tmuxCopyHint"), { duration: 8000 });
  });
  on("mouseup", () => {
    dragging = false;
  });

  on(
    "keydown",
    (e) => {
      if (e.key !== "Backspace" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (s.env.config.backspaceMode !== "control-h") return;
      // The program asked for every key itself.
      if ((s.kitty?.flags() ?? 0) & ALL_KEYS) return;
      e.preventDefault();
      e.stopPropagation();
      s.sendUserInput("\x08");
    },
    true,
  );
  // On macOS Electron, Chromium's focus traversal can eat Tab before xterm
  // sees it. preventDefault in capture stops that and xterm still gets it.
  on(
    "keydown",
    (e) => {
      if (isTabKeyEvent(e)) e.preventDefault();
    },
    true,
  );

  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  const observer = new ResizeObserver(() => {
    // Hidden tabs still see layout changes; skip fit work for them. While a
    // pane line is dragged the fit waits for the drag to end.
    if (!s.props.isVisible || layoutDragging()) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (s.props.isVisible) s.performFit();
    }, 50);
  });
  observer.observe(element.parentElement ?? element);
  const stopDragWatch = onLayoutDragEnd(() => {
    if (s.props.isVisible) s.performFit();
  });
  undo.push(() => {
    observer.disconnect();
    stopDragWatch();
    if (resizeTimer) clearTimeout(resizeTimer);
  });

  // One finger drags go through xterm's real wheel path, so scrollback,
  // tmux and mouse reporting behave like a desktop wheel.
  let disposeTouch = () => {};
  let gone = false;
  void loadTouchInputSettings(s.env.api).then((settings) => {
    if (!gone) {
      disposeTouch = installTouchWheelCoordinator(element, undefined, settings);
    }
  });
  undo.push(() => {
    gone = true;
    disposeTouch();
  });

  return () => {
    for (const fn of undo.splice(0).reverse()) fn();
  };
}
