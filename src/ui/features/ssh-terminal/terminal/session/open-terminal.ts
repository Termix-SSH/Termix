import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { MultiLineWebLinksAddon } from "../terminal-links";
import type { SessionBase } from "./session-base";
import { initialOptions, loadFonts } from "./terminal-options";
import { createKeyHandler } from "./key-handler";
import { createSessionKeyboard } from "./session-keyboard";
import { HighlightLayer } from "../../look/highlight-layer";
import { subscribeWatch } from "../../terminal-tools/watch/watch-store";
import { installDomEvents, installWheel } from "./dom-events";
import { createSessionShell } from "../shell/session-shell";
import { applyTerminalSpacing } from "./terminal-spacing";
import { syncTimeColumn } from "./time-setting";
import { repaintTerminal } from "../../look/terminal-global-styles";
import { setLigatures } from "../../look/ligatures";
import { RobustClipboardProvider } from "@/lib/clipboard-provider";
import { getCustomKeybindings } from "@/app-api";

const TEXTAREA_ATTRIBUTES: Record<string, string> = {
  autocomplete: "off",
  autocorrect: "off",
  autocapitalize: "none",
  spellcheck: "false",
  "data-gramm": "false",
  "data-gramm_editor": "false",
  "data-enable-grammarly": "false",
};

function onLinkClick(s: SessionBase, event: MouseEvent, uri: string) {
  const url = /^https?:\/\//i.test(uri) ? uri : `https://${uri}`;
  const behavior = s.env.config.linkClickBehavior;
  const modifier = event.ctrlKey || event.metaKey;
  // A plain click is left alone so it can select text.
  if (behavior === "modifier" && !modifier) return;
  if (behavior === "direct" || modifier) {
    window.open(url, "_blank", "noopener,noreferrer");
  } else {
    s.set({ linkDialog: url });
  }
}

function watchKeybindings(s: SessionBase): () => void {
  let cancelled = false;
  const load = () => {
    getCustomKeybindings()
      .then((bindings) => {
        if (!cancelled)
          s.customKeybindings = bindings.filter((kb) => kb.enabled);
      })
      .catch(() => {
        // Keep the bindings we had.
      });
  };
  load();
  window.addEventListener("customKeybindingsChanged", load);
  return () => {
    cancelled = true;
    window.removeEventListener("customKeybindingsChanged", load);
  };
}

/** Creates xterm in the element with its addons and listeners. */
export function openTerminal(s: SessionBase, element: HTMLElement): () => void {
  const term = new Terminal(initialOptions(s));
  const fit = new FitAddon();
  const clipboardProvider = new RobustClipboardProvider();
  s.term = term;
  s.fitAddon = fit;
  term.loadAddon(fit);
  term.loadAddon(new ClipboardAddon(undefined, clipboardProvider));
  term.loadAddon(new Unicode11Addon());
  term.loadAddon(
    new MultiLineWebLinksAddon((event, uri) => onLinkClick(s, event, uri)),
  );
  // Links a program names itself (OSC 8). xterm lets only web addresses by.
  term.options.linkHandler = {
    activate: (event, uri) => onLinkClick(s, event, uri),
  };
  term.unicode.activeVersion = "11";

  element.setAttribute("translate", "no");
  term.open(element);
  setLigatures(term, !!s.env.config.fontLigatures);
  s.shell = createSessionShell(s, term);
  s.kitty = createSessionKeyboard(s, term);
  s.highlights = new HighlightLayer(term);
  s.updateHighlights();
  const unwatch = subscribeWatch(() => s.updateHighlights());
  syncTimeColumn(s);
  applyTerminalSpacing(s);
  const textarea = element.querySelector("textarea");
  for (const [name, value] of Object.entries(TEXTAREA_ATTRIBUTES)) {
    textarea?.setAttribute(name, value);
  }
  const title = term.onTitleChange((value) => {
    if (value) s.props.onTitleChange?.(value);
  });
  void loadFonts(s).then(() => {
    if (s.disposed) return;
    repaintTerminal(term);
    s.times?.remeasure();
    s.fitTerminal();
  });

  const undoWheel = installWheel(s);
  s.fitTerminal();
  // Two frames, so fonts and flex layout settle before the size counts.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (s.disposed) return;
      s.fitTerminal();
      s.set({ isFitted: true });
    }),
  );

  term.attachCustomKeyEventHandler(createKeyHandler(s));
  const undoDom = installDomEvents(s, element);
  const undoKeys = watchKeybindings(s);
  s.loadRenderers();

  return () => {
    s.shell?.dispose();
    s.shell = null;
    s.kitty?.dispose();
    s.kitty = null;
    unwatch();
    s.highlights?.dispose();
    s.highlights = null;
    s.times?.dispose();
    s.times = null;
    title.dispose();
    undoWheel();
    undoDom();
    undoKeys();
    clipboardProvider.dispose();
  };
}
