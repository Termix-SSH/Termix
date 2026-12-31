import "@xterm/xterm/css/xterm.css";
import { Terminal, type ITerminalOptions } from "@xterm/xterm";
import { SearchAddon } from "@xterm/addon-search";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { loadRendererAddons } from "@/features/ssh-terminal/terminal/terminal-renderers";
import type { Frame, TerminalEvent } from "./frames";
import type { SavedScreen, Stage } from "./playback";

/** xterm draws this many characters well within a frame. */
const MAX_WAITING = 512 * 1024;
const MIN_FONT = 4;

interface SavedTerminal {
  cols: number;
  rows: number;
  data: string;
}

/** What xterm doesn't offer on its API. Anything missing means don't save. */
interface XtermInternals {
  _core?: {
    buffer?: { scrollTop?: number; scrollBottom?: number };
    coreService?: { isCursorHidden?: boolean };
    _charsetService?: { charset?: unknown };
    _inputHandler?: { _parser?: { currentState?: number } };
    _renderService?: {
      dimensions?: { css?: { cell?: { width: number; height: number } } };
    };
  };
}

const internals = (terminal: Terminal) =>
  (terminal as unknown as XtermInternals)._core;

/** Draws a terminal recording in the viewer's own colors and font. */
export class TerminalStage implements Stage<TerminalEvent> {
  readonly saveEvery = 1024 * 1024;
  readonly terminal: Terminal;
  private readonly serializer = new SerializeAddon();
  private readonly search = new SearchAddon();
  private waiting = 0;
  private fontSize: number;
  private room: { width: number; height: number; larger: boolean } | null =
    null;

  constructor(parent: HTMLElement, options: ITerminalOptions) {
    this.fontSize = options.fontSize ?? 14;
    this.terminal = new Terminal({
      ...options,
      cols: 80,
      rows: 24,
      disableStdin: true,
      allowProposedApi: true,
      cursorBlink: false,
      cursorInactiveStyle: options.cursorStyle ?? "block",
    });
    this.terminal.loadAddon(this.serializer);
    this.terminal.loadAddon(this.search);
    this.terminal.loadAddon(new Unicode11Addon());
    this.terminal.unicode.activeVersion = "11";
    parent.setAttribute("translate", "no");
    this.terminal.open(parent);
    loadRendererAddons(this.terminal, {
      gpuRendering: true,
      inlineImages: true,
    });
  }

  apply({ data }: Frame<TerminalEvent>): void {
    if (data.type === "output") {
      this.waiting += data.text.length;
      this.terminal.write(data.text, () => {
        this.waiting -= data.text.length;
      });
    } else {
      // In line with the text, so what came before keeps the old size.
      this.terminal.write("", () => this.resize(data.cols, data.rows));
    }
  }

  busy(): boolean {
    return this.waiting > MAX_WAITING;
  }

  settle(): Promise<void> {
    return new Promise((resolve) => this.terminal.write("", resolve));
  }

  reset(): void {
    this.terminal.reset();
  }

  save(): Promise<SavedScreen | null> {
    return new Promise((resolve) =>
      this.terminal.write("", () => {
        const data = this.screen();
        resolve(
          data === null
            ? null
            : {
                size: data.length * 2,
                state: {
                  cols: this.terminal.cols,
                  rows: this.terminal.rows,
                  data,
                } satisfies SavedTerminal,
              },
        );
      }),
    );
  }

  load(state: unknown): Promise<void> {
    const { cols, rows, data } = state as SavedTerminal;
    this.terminal.reset();
    this.resize(cols, rows);
    return new Promise((resolve) => this.terminal.write(data, resolve));
  }

  destroy(): void {
    this.terminal.dispose();
  }

  /** Shrinks the text until the recorded size fits, and may enlarge it. */
  fit(width: number, height: number, larger: boolean): void {
    this.room = { width, height, larger };
    const { terminal } = this;
    /** How often the terminal fits in the room, with its size now. */
    const spare = () => {
      const cell = internals(terminal)?._renderService?.dimensions?.css?.cell;
      return cell?.width && cell.height
        ? Math.min(
            width / (cell.width * terminal.cols),
            height / (cell.height * terminal.rows),
          )
        : null;
    };
    const now = spare();
    if (!now || width <= 0 || height <= 0) return;
    const current = terminal.options.fontSize ?? this.fontSize;
    const most = larger ? this.fontSize * 3 : this.fontSize;
    let next = Math.max(
      MIN_FONT,
      Math.min(most, Math.floor(current * now * 4) / 4),
    );
    if (next !== current) terminal.options.fontSize = next;
    // Letters take whole pixels, so it can still be a little too large.
    while (next > MIN_FONT && (spare() ?? 1) < 1) {
      next = Math.max(MIN_FONT, next - 0.25);
      terminal.options.fontSize = next;
    }
  }

  setLook(options: ITerminalOptions): void {
    this.fontSize = options.fontSize ?? this.fontSize;
    const { fontSize: _fontSize, ...look } = options;
    Object.assign(this.terminal.options, look);
    this.refit();
  }

  /** Marks the text on screen, the newest place first. */
  highlight(text: string): void {
    this.terminal.clearSelection();
    if (text) this.search.findPrevious(text);
  }

  /** The selection, or without one everything on the screen. */
  copyText(): string {
    const selected = this.terminal.getSelection();
    if (selected) return selected;
    const { active } = this.terminal.buffer;
    const lines: string[] = [];
    for (let row = 0; row < this.terminal.rows; row++) {
      const line = active.getLine(active.viewportY + row);
      lines.push(line?.translateToString(true) ?? "");
    }
    return lines.join("\n").trimEnd();
  }

  private resize(cols: number, rows: number): void {
    this.terminal.resize(Math.min(cols, 1000), Math.min(rows, 500));
    this.refit();
  }

  private refit(): void {
    if (this.room)
      this.fit(this.room.width, this.room.height, this.room.larger);
  }

  /** The screen as text that draws it again, when that is safe to make now. */
  private screen(): string | null {
    const core = internals(this.terminal);
    const top = core?.buffer?.scrollTop;
    const bottom = core?.buffer?.scrollBottom;
    if (
      top === undefined ||
      bottom === undefined ||
      // In the middle of an escape sequence, or drawing with line characters.
      core?._inputHandler?._parser?.currentState !== 0 ||
      core._charsetService?.charset ||
      this.terminal.modes.originMode
    ) {
      return null;
    }
    let data = this.serializer.serialize();
    if (top !== 0 || bottom !== this.terminal.rows - 1) {
      const { cursorX, cursorY } = this.terminal.buffer.active;
      data += `\x1b[${top + 1};${bottom + 1}r\x1b[${cursorY + 1};${cursorX + 1}H`;
    }
    if (core.coreService?.isCursorHidden) data += "\x1b[?25l";
    return data;
  }
}
