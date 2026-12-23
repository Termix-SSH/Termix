const TERMINAL_STYLES = `
@font-face {
  font-family: 'Caskaydia Cove Nerd Font Mono';
  src: url('./fonts/CaskaydiaCoveNerdFontMono-Regular.ttf') format('truetype');
  font-weight: normal;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'Caskaydia Cove Nerd Font Mono';
  src: url('./fonts/CaskaydiaCoveNerdFontMono-Bold.ttf') format('truetype');
  font-weight: bold;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'Caskaydia Cove Nerd Font Mono';
  src: url('./fonts/CaskaydiaCoveNerdFontMono-Italic.ttf') format('truetype');
  font-weight: normal;
  font-style: italic;
  font-display: swap;
}

@font-face {
  font-family: 'Caskaydia Cove Nerd Font Mono';
  src: url('./fonts/CaskaydiaCoveNerdFontMono-BoldItalic.ttf') format('truetype');
  font-weight: bold;
  font-style: italic;
  font-display: swap;
}

.xterm .xterm-viewport::-webkit-scrollbar {
  width: var(--tmx-space-2);
  background: transparent;
}
.xterm .xterm-viewport::-webkit-scrollbar-thumb {
  background: var(--tmx-scrollbar);
  border-radius: var(--tmx-radius-control);
}
.xterm .xterm-viewport::-webkit-scrollbar-thumb:hover {
  background: var(--tmx-fg-dim);
}
.xterm .xterm-viewport {
  scrollbar-width: thin;
  scrollbar-color: var(--tmx-scrollbar) transparent;
  background-color: transparent !important;
}

.xterm {
  font-feature-settings: "liga" 0, "calt" 0;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

.xterm .xterm-screen {
  font-variant-ligatures: none;
}

.xterm .xterm-screen .xterm-char {
  font-feature-settings: "liga" 0, "calt" 0;
}

.xterm.termix-ligatures,
.xterm.termix-ligatures .xterm-screen,
.xterm.termix-ligatures .xterm-screen .xterm-char,
.xterm.termix-ligatures .xterm-rows span {
  font-feature-settings: "liga" 1, "calt" 1;
  font-variant-ligatures: normal;
}
`;

/**
 * The terminal font faces and xterm scrollbar rules, added to the page while
 * this plugin is active. Returns the disposer.
 */
export function installTerminalGlobalStyles(): () => void {
  if (typeof document === "undefined") return () => {};
  const style = document.createElement("style");
  style.dataset.termixTerminalStyles = "";
  style.textContent = TERMINAL_STYLES;
  document.head.appendChild(style);
  return () => style.remove();
}

// Canvas fillText() does not reliably trigger @font-face fetches on every
// browser engine (notably Android WebView) the way rendering real DOM text
// does. xterm.js draws glyphs to a <canvas>, so without an explicit load the
// terminal can keep painting the fallback font's tofu boxes even after
// document.fonts.ready resolves. Forcing the load here ensures the glyph
// data is actually fetched before the terminal renders with it. Resolves once
// the faces have loaded, so the terminal can redraw with them.
export function ensureTerminalFontsLoaded(fontFamily: string): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) {
    return Promise.resolve();
  }
  const specs = [
    `400 medium "${fontFamily}"`,
    `700 medium "${fontFamily}"`,
    `italic 400 medium "${fontFamily}"`,
    `italic 700 medium "${fontFamily}"`,
  ];
  return Promise.all(
    specs.map((spec) => document.fonts.load(spec).catch(() => [])),
  ).then(() => {});
}

/**
 * Redraws a terminal with the fonts it has now. Glyphs drawn before a font
 * arrived stay cached in the renderer's atlas as boxes (Chrome) until it is
 * cleared.
 */
export function repaintTerminal(terminal: {
  rows: number;
  clearTextureAtlas: () => void;
  refresh: (start: number, end: number) => void;
}): void {
  try {
    terminal.clearTextureAtlas();
    terminal.refresh(0, terminal.rows - 1);
  } catch {
    // The terminal closed before the font arrived.
  }
}
