import type { IDisposable, Terminal } from "@xterm/xterm";
import {
  ALL_KEYS,
  EVENT_TYPES,
  SUPPORTED_FLAGS,
  encodeKittyKey,
  isThirdLevel,
  legacyKey,
  type KeyContext,
} from "./kitty-encode";

/** Programs push one or two levels; the protocol asks for a limit. */
const STACK_LIMIT = 16;

export interface KittyKeyboardOptions {
  /** Off leaves every sequence unanswered, so programs see no support. */
  enabled: () => boolean;
  /** Answers a program's question. */
  reply: (data: string) => void;
  /**
   * A key the user pressed. `legacy` is what it would have sent without the
   * protocol, or null for a key release.
   */
  send: (data: string, legacy: string | null) => void;
  macOptionIsMeta: () => boolean;
}

interface Screen {
  flags: number;
  stack: number[];
}

const emptyScreen = (): Screen => ({ flags: 0, stack: [] });

/** Tabs, splits, side list, sidebar and fullscreen. */
const APP_CODES = new Set([
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "Minus",
  "KeyE",
  "KeyF",
  "KeyL",
]);

/** Termix keeps its own shortcuts also while a program asks for keys. */
const isAppShortcut = (e: KeyboardEvent) =>
  e.ctrlKey && e.shiftKey && !e.altKey && APP_CODES.has(e.code);

/**
 * The kitty keyboard protocol for one terminal: what the program asked for,
 * kept apart for the normal and the alternate screen, and the keys encoded
 * that way.
 */
export class KittyKeyboard {
  private normal = emptyScreen();
  private alternate = emptyScreen();
  private replaying = false;
  /** Keys sent to the program, whose release it wants to hear about. */
  private readonly down = new Set<string>();
  private readonly undo: IDisposable[];

  constructor(
    private readonly term: Terminal,
    private readonly options: KittyKeyboardOptions,
  ) {
    const { parser } = term;
    const first = (params: (number | number[])[], fallback: number) => {
      const value = params[0];
      return typeof value === "number" && value > 0 ? value : fallback;
    };
    const handle = (run: (params: (number | number[])[]) => void) => {
      return (params: (number | number[])[]) => {
        if (this.options.enabled()) run(params);
        return true;
      };
    };
    // A full reset ends every mode; xterm still has to do its part.
    const onReset = () => {
      this.reset();
      return false;
    };
    // The command ended, so whatever it asked for is over, also when it died.
    const onMark = (data: string) => {
      if (data === "D" || data.startsWith("D;")) this.reset();
      return false;
    };
    this.undo = [
      parser.registerCsiHandler(
        { prefix: "?", final: "u" },
        handle(() => {
          if (!this.replaying) this.options.reply(`\x1b[?${this.flags()}u`);
        }),
      ),
      parser.registerCsiHandler(
        { prefix: ">", final: "u" },
        handle((params) => {
          const screen = this.screen();
          screen.stack.push(screen.flags);
          if (screen.stack.length > STACK_LIMIT) screen.stack.shift();
          screen.flags = first(params, 0) & SUPPORTED_FLAGS;
        }),
      ),
      parser.registerCsiHandler(
        { prefix: "<", final: "u" },
        handle((params) => {
          const screen = this.screen();
          const count = Math.min(first(params, 1), STACK_LIMIT + 1);
          for (let i = 0; i < count; i++) {
            screen.flags = screen.stack.pop() ?? 0;
          }
        }),
      ),
      parser.registerCsiHandler(
        { prefix: "=", final: "u" },
        handle((params) => {
          const screen = this.screen();
          const flags = first(params, 0) & SUPPORTED_FLAGS;
          const mode = typeof params[1] === "number" ? params[1] : 1;
          if (mode === 2) screen.flags |= flags;
          else if (mode === 3) screen.flags &= ~flags;
          else screen.flags = flags;
        }),
      ),
      parser.registerEscHandler({ final: "c" }, onReset),
      parser.registerCsiHandler({ intermediates: "!", final: "p" }, onReset),
      parser.registerOscHandler(133, onMark),
      parser.registerOscHandler(633, onMark),
    ];
  }

  /** The enhancements in force on the screen being shown. */
  flags(): number {
    return this.options.enabled() ? this.screen().flags : 0;
  }

  /**
   * A keydown that reached the terminal. True when the key was sent here, so
   * xterm must not see it.
   */
  handleKeyDown(e: KeyboardEvent): boolean {
    const flags = this.flags();
    // Composition belongs to the input method. Super is the browser's.
    if (!flags || e.isComposing || e.keyCode === 229 || e.metaKey) return false;
    if (isAppShortcut(e)) return false;
    const context = this.context(e);
    if (
      flags & EVENT_TYPES &&
      !(isThirdLevel(e, context) && !(flags & ALL_KEYS))
    ) {
      this.down.add(e.code);
    }
    const data = encodeKittyKey(
      e,
      flags,
      e.repeat ? "repeat" : "press",
      context,
    );
    if (data === null) return false;
    e.preventDefault();
    e.stopPropagation();
    this.typed(data, legacyKey(e));
    return true;
  }

  handleKeyUp(e: KeyboardEvent): void {
    if (!this.down.delete(e.code)) return;
    const data = encodeKittyKey(e, this.flags(), "release", this.context(e));
    if (data !== null) this.options.send(data, null);
  }

  /** Writes output from before a reattach: its questions are not answered. */
  writeReplay(write: () => void): void {
    this.term.write("", () => {
      this.replaying = true;
    });
    write();
    this.term.write("", () => {
      this.replaying = false;
    });
  }

  /** A new shell, or a reset terminal. */
  reset(): void {
    this.normal = emptyScreen();
    this.alternate = emptyScreen();
    this.down.clear();
  }

  dispose(): void {
    for (const item of this.undo) item.dispose();
    this.reset();
  }

  private screen(): Screen {
    return this.term.buffer.active.type === "alternate"
      ? this.alternate
      : this.normal;
  }

  private context(e: KeyboardEvent): KeyContext {
    const platform = navigator.platform;
    return {
      mac: /mac|iphone|ipad/i.test(platform),
      windows: /win/i.test(platform),
      macOptionIsMeta: this.options.macOptionIsMeta(),
      altGraph: e.getModifierState?.("AltGraph") ?? false,
    };
  }

  private typed(data: string, legacy: string): void {
    // What xterm does for a key it sends itself.
    this.term.scrollToBottom();
    this.term.clearSelection();
    this.options.send(data, legacy);
  }
}
