import type { CSSProperties } from "react";
import type { SessionBase } from "./session-base";
import { historyCompletesTab, isTabKeyEvent } from "../terminal-key-event";

interface CoreDims {
  _core?: {
    _renderService?: {
      dimensions?: { css?: { cell?: { width?: number; height?: number } } };
    };
  };
}

const plain = (e: KeyboardEvent) =>
  !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;

const acceptsGhost = (e: KeyboardEvent) =>
  e.ctrlKey
    ? !e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "f"
    : (e.key === "ArrowRight" || e.key === "End") && plain(e);

/**
 * History suggestions: the gray ghost text after the cursor and the Tab
 * list. Both stay out of full screen apps, where history means nothing.
 */
export class Autocomplete {
  history: string[] = [];
  private listCommand = "";
  private ghostCommand = "";
  private ghostText = "";
  private suppressed = false;

  constructor(private readonly s: SessionBase) {}

  private enabled(): boolean {
    return (
      !!this.s.env.user.commandAutocomplete && !this.s.output.alternateScreen
    );
  }

  remember(command: string): void {
    if (!this.history.includes(command)) {
      this.history = [command, ...this.history];
    }
  }

  forget(command: string): void {
    this.history = this.history.filter((cmd) => cmd !== command);
  }

  clearSuggestion(): void {
    this.ghostText = "";
    this.ghostCommand = "";
    if (this.s.state.autosuggestion) this.s.set({ autosuggestion: null });
  }

  dismissList(): void {
    this.listCommand = "";
    if (this.s.state.autocomplete) this.s.set({ autocomplete: null });
  }

  private cursorPosition(): {
    top: number;
    left: number;
    style: CSSProperties;
  } | null {
    const term = this.s.term;
    const el = this.s.element;
    if (!term || !el) return null;
    const screen = el.querySelector<HTMLElement>(".xterm-screen") ?? el;
    const rows = el.querySelector<HTMLElement>(".xterm-rows") ?? screen;
    const screenRect = screen.getBoundingClientRect();
    const rowsRect = rows.getBoundingClientRect();
    const computed = window.getComputedStyle(rows);
    const cell = (term as typeof term & CoreDims)._core?._renderService
      ?.dimensions?.css?.cell;
    const cellWidth =
      cell?.width || (term.cols > 0 ? rowsRect.width / term.cols : 10);
    const cellHeight =
      cell?.height || (term.rows > 0 ? rowsRect.height / term.rows : 20);
    const o = term.options;
    return {
      top: Math.max(
        0,
        screenRect.top + term.buffer.active.cursorY * cellHeight,
      ),
      left: Math.max(
        0,
        screenRect.left + term.buffer.active.cursorX * cellWidth,
      ),
      style: {
        fontFamily:
          typeof o.fontFamily === "string" ? o.fontFamily : computed.fontFamily,
        fontSize:
          typeof o.fontSize === "number"
            ? `${o.fontSize}px`
            : computed.fontSize,
        lineHeight:
          typeof o.lineHeight === "number"
            ? `${cellHeight}px`
            : computed.lineHeight,
        letterSpacing: `${o.letterSpacing ?? 0}px`,
      },
    };
  }

  private updateSuggestion(): void {
    if (!this.enabled() || this.suppressed) return this.clearSuggestion();
    const current = this.s.tracker.command.trim();
    if (!current || this.s.state.autocomplete) return this.clearSuggestion();
    const match = this.history.find(
      (cmd) => cmd.startsWith(current) && cmd.length > current.length,
    );
    const position = match ? this.cursorPosition() : null;
    if (!match || !position) return this.clearSuggestion();
    const text = match.substring(current.length);
    this.ghostCommand = current;
    this.ghostText = text;
    this.s.set({
      autosuggestion: {
        text,
        position: { top: position.top, left: position.left },
        style: position.style,
      },
    });
  }

  /** After output is drawn, so the cursor is where the echo left it. */
  scheduleSuggestion(): void {
    requestAnimationFrame(() => this.updateSuggestion());
  }

  /** Typed input changes or hides the ghost text. */
  onTyped(data: string): void {
    const resets =
      data === "\r" ||
      data === "\n" ||
      data.includes("\x03") ||
      data.includes("\x04") ||
      data.includes("\x15");
    const edit =
      data.includes("\x08") ||
      data.includes("\x7f") ||
      Array.from(data).some((ch) => {
        const code = ch.charCodeAt(0);
        return code >= 32 && code <= 126;
      });
    if (resets) {
      this.suppressed = false;
      this.clearSuggestion();
    } else if (data.includes("\x1b")) {
      this.suppressed = true;
      this.clearSuggestion();
    } else if (edit) {
      // Don't recompute here: the cursor only moves once the server echoes
      // the input, and the data handler schedules the update then.
      this.clearSuggestion();
    }
  }

  private complete(full: string, typed: string): void {
    for (const ch of full.substring(typed.length)) this.s.sendUserInput(ch);
    this.s.tracker.command = full;
  }

  acceptSuggestion(): boolean {
    const text = this.ghostText;
    if (!text || this.s.ws?.readyState !== WebSocket.OPEN) return false;
    this.complete(this.ghostCommand + text, this.ghostCommand);
    this.suppressed = false;
    this.clearSuggestion();
    return true;
  }

  /** A click on an entry in the Tab list. */
  select(command: string): void {
    if (!this.s.ws) return;
    this.complete(command, this.listCommand);
    this.dismissList();
    this.clearSuggestion();
    setTimeout(() => this.s.term?.focus(), 50);
  }

  setSelected(index: number): void {
    const list = this.s.state.autocomplete;
    if (list) this.s.set({ autocomplete: { ...list, selected: index } });
  }

  private openList(matches: string[], current: string): void {
    const term = this.s.term;
    const rect = this.s.element?.getBoundingClientRect();
    this.listCommand = current;
    this.clearSuggestion();
    let position = { top: 0, left: 0 };
    if (term && rect) {
      const cellHeight = term.rows > 0 ? rect.height / term.rows : 20;
      const cellWidth = term.cols > 0 ? rect.width / term.cols : 10;
      const menuHeight = Math.min(matches.length * 32 + 32, 240);
      const { cursorX, cursorY } = term.buffer.active;
      const bottom = rect.top + (cursorY + 1) * cellHeight;
      const top = rect.top + cursorY * cellHeight;
      const below = window.innerHeight - bottom;
      const above = below < menuHeight && top > below;
      position = {
        top: above ? Math.max(0, top - menuHeight) : bottom,
        left: Math.max(0, rect.left + cursorX * cellWidth),
      };
    }
    this.s.set({
      autocomplete: { suggestions: matches, selected: 0, position },
    });
  }

  private onTab(): void {
    const sendTab = () => this.s.sendUserInput("\t");
    const line = this.s.tracker.command;
    if (!this.enabled() || !historyCompletesTab(line)) {
      this.clearSuggestion();
      sendTab();
      return;
    }
    if (this.s.ws?.readyState !== WebSocket.OPEN) return;
    const current = line.trim();
    const matches = this.history
      .filter((cmd) => cmd.startsWith(current) && cmd.length > current.length)
      .slice(0, 5);
    if (matches.length === 1) {
      this.complete(matches[0], current);
      this.clearSuggestion();
    } else if (matches.length > 1) {
      this.openList(matches, current);
    } else {
      this.clearSuggestion();
      sendTab();
    }
  }

  /** A key while the list is open. True when the list used it. */
  private listKey(
    e: KeyboardEvent,
    list: NonNullable<SessionBase["state"]["autocomplete"]>,
  ): boolean {
    const count = list.suggestions.length;
    if (e.key === "ArrowDown" || (isTabKeyEvent(e) && plain(e))) {
      this.setSelected(list.selected < count - 1 ? list.selected + 1 : 0);
      return true;
    }
    if (e.key === "ArrowUp") {
      this.setSelected(list.selected > 0 ? list.selected - 1 : count - 1);
      return true;
    }
    const picks = e.key === "Enter" && count > 0;
    if (picks) this.complete(list.suggestions[list.selected], this.listCommand);
    this.dismissList();
    return picks || e.key === "Escape";
  }

  /** The keys that take the ghost text, and Tab. True when used. */
  private lineKey(e: KeyboardEvent): boolean {
    if (this.ghostText && acceptsGhost(e)) {
      this.acceptSuggestion();
      return true;
    }
    if (!isTabKeyEvent(e) || e.ctrlKey || e.altKey || e.metaKey) return false;
    if (e.shiftKey) this.s.sendUserInput("\x1b[Z");
    else this.onTab();
    return true;
  }

  /**
   * The list keys, the ghost text accept keys and Tab. Returns false when
   * the key was used, true to let xterm have it, null when not ours.
   */
  handleKey(e: KeyboardEvent): boolean | null {
    const list = this.s.state.autocomplete;
    const used = list ? this.listKey(e, list) : this.lineKey(e);
    if (!used) return list ? true : null;
    e.preventDefault();
    e.stopPropagation();
    return false;
  }
}
