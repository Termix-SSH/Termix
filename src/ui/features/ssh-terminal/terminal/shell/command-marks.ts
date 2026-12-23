import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";

/** xterm moves every marker on every line it drops, so there is an end to it. */
export const MAX_MARKS = 300;
/** Room left of the text for the marks, in px. */
export const MARK_GUTTER = 12;

export interface CommandMark {
  id: number;
  prompt: IMarker;
  /** Where its output starts and stops. */
  output: IMarker;
  end: IMarker | null;
  /** The last line has text the prompt came right after. */
  endsMidLine: boolean;
  exit: number | null;
  startedAt: number;
  /** Null while it runs, and when the time is not known. */
  ms: number | null;
  decoration: IDecoration | null;
}

export type MarkEvent = "enter" | "leave" | "click";

interface MarkOptions {
  onMark: (event: MarkEvent, mark: CommandMark, element: HTMLElement) => void;
  /** Read aloud and used as the button's name. */
  label: (mark: CommandMark) => string;
}

const BASE =
  "tmx-command-mark cursor-pointer after:absolute after:inset-y-0.5 after:left-1 after:w-1 after:rounded-control";

function look(mark: CommandMark, current: boolean): string {
  const color = !mark.end
    ? "after:bg-warn"
    : mark.exit
      ? "after:bg-error"
      : current
        ? "after:bg-focus"
        : "after:bg-fg-dim";
  return `${BASE} ${color}${current ? " after:w-2" : ""}`;
}

/** The commands of one terminal: a mark beside each and ways to reach them. */
export class CommandMarks {
  private marks: CommandMark[] = [];
  private prompt: IMarker | null = null;
  private jumpedTo: { mark: CommandMark; viewport: number } | null = null;
  private nextId = 1;

  constructor(
    private readonly term: Terminal,
    private readonly options: MarkOptions,
  ) {}

  get running(): CommandMark | null {
    const last = this.marks[this.marks.length - 1];
    return last && !last.end ? last : null;
  }

  has(): boolean {
    return this.marks.length > 0;
  }

  /** The newest command that has ended, or the one that runs. */
  last(): CommandMark | null {
    return this.marks.filter((mark) => mark.end).pop() ?? this.running;
  }

  onPrompt(): void {
    const running = this.running;
    // The shell started a prompt without saying how the command ended.
    if (running) this.finish(running, null, null);
    // Drawn again, after a resize or an empty Enter.
    this.prompt?.dispose();
    this.prompt = this.markLine();
    // "clear" wipes the screen without dropping lines, so older marks can sit
    // where this prompt is now.
    const line = this.prompt?.line ?? -1;
    if (line < 0) return;
    while (this.marks.length) {
      const last = this.marks[this.marks.length - 1];
      if (last.prompt.line < line) break;
      this.drop(last);
    }
  }

  onOutput(now: number): void {
    // Ctrl+C at a prompt sends no end, and a second start means the same one.
    if (this.running) return;
    const output = this.markLine();
    if (!output) return;
    const prompt = this.prompt?.isDisposed === false ? this.prompt : output;
    this.prompt = null;
    const mark: CommandMark = {
      id: this.nextId++,
      prompt,
      output,
      end: null,
      endsMidLine: false,
      exit: null,
      startedAt: now,
      ms: null,
      decoration: null,
    };
    this.marks.push(mark);
    // Gone with the scrollback, or with a cleared screen.
    prompt.onDispose(() => this.drop(mark));
    if (this.marks.length > MAX_MARKS) this.drop(this.marks[0]);
    this.decorate(mark);
  }

  onEnd(exit: number | null, ms: number | null): void {
    const running = this.running;
    if (running) this.finish(running, exit, ms);
  }

  /** The text a command printed. Empty when it printed nothing. */
  text(mark: CommandMark): string {
    const rows = this.rows(mark);
    if (!rows) return "";
    const buffer = this.term.buffer.normal;
    let text = "";
    for (let row = rows.first; row <= rows.last; row++) {
      const line = buffer.getLine(row);
      if (!line) continue;
      const wrapsOn =
        row < rows.last && buffer.getLine(row + 1)?.isWrapped === true;
      if (row > rows.first && !line.isWrapped) text += "\n";
      text += line.translateToString(!wrapsOn);
    }
    return text;
  }

  select(mark: CommandMark): void {
    const rows = this.rows(mark);
    if (!rows) return;
    this.reveal(mark);
    this.term.selectLines(rows.first, rows.last);
  }

  /** Goes to the command before or after the one shown. False with none. */
  jump(direction: -1 | 1): boolean {
    const buffer = this.term.buffer.active;
    if (buffer.type !== "normal" || !this.has()) return false;
    const from =
      this.jumpedTo &&
      this.jumpedTo.viewport === buffer.viewportY &&
      this.marks.includes(this.jumpedTo.mark)
        ? this.jumpedTo.mark.prompt.line
        : buffer.viewportY < buffer.baseY
          ? buffer.viewportY
          : buffer.baseY + buffer.cursorY;
    const target =
      direction < 0
        ? this.marks.filter((mark) => mark.prompt.line < from).pop()
        : this.marks.find((mark) => mark.prompt.line > from);
    if (target) this.reveal(target);
    else if (direction > 0) {
      this.leaveJump();
      this.term.scrollToBottom();
    }
    return true;
  }

  /** Typing goes on at the bottom, so the next jump starts there again. */
  leaveJump(): void {
    const mark = this.jumpedTo?.mark;
    this.jumpedTo = null;
    if (mark) this.redraw(mark);
  }

  clear(): void {
    this.prompt?.dispose();
    this.prompt = null;
    for (const mark of [...this.marks]) this.drop(mark);
  }

  private reveal(mark: CommandMark): void {
    this.leaveJump();
    this.term.scrollToLine(mark.prompt.line);
    this.jumpedTo = { mark, viewport: this.term.buffer.active.viewportY };
    this.redraw(mark);
  }

  private rows(mark: CommandMark): { first: number; last: number } | null {
    if (mark.output.line < 0) return null;
    const buffer = this.term.buffer.normal;
    const last = mark.end
      ? mark.end.line - (mark.endsMidLine ? 0 : 1)
      : buffer.baseY + buffer.cursorY;
    return last < mark.output.line ? null : { first: mark.output.line, last };
  }

  // Undefined while a full screen program runs: marks belong to the scrollback.
  private markLine(): IMarker | null {
    return this.term.registerMarker(0) ?? null;
  }

  private finish(
    mark: CommandMark,
    exit: number | null,
    ms: number | null,
  ): void {
    mark.end = this.markLine();
    if (!mark.end) {
      this.drop(mark);
      return;
    }
    mark.endsMidLine = this.term.buffer.normal.cursorX > 0;
    mark.exit = exit;
    mark.ms = ms;
    this.redraw(mark);
  }

  private drop(mark: CommandMark): void {
    const at = this.marks.indexOf(mark);
    if (at < 0) return;
    this.marks.splice(at, 1);
    if (this.jumpedTo?.mark === mark) this.jumpedTo = null;
    mark.decoration?.dispose();
    mark.prompt.dispose();
    mark.output.dispose();
    mark.end?.dispose();
  }

  private decorate(mark: CommandMark): void {
    const decoration = this.term.registerDecoration({
      marker: mark.prompt,
      width: 1,
      layer: "top",
    });
    if (!decoration) return;
    mark.decoration = decoration;
    let wired: HTMLElement | null = null;
    decoration.onRender((element) => {
      if (wired !== element) {
        wired = element;
        this.wire(mark, element);
      }
      // xterm sets a cell's width again after a resize.
      element.style.width = `${MARK_GUTTER}px`;
    });
  }

  private wire(mark: CommandMark, element: HTMLElement): void {
    element.style.marginLeft = `${-MARK_GUTTER}px`;
    const tell = (event: MarkEvent) =>
      this.options.onMark(event, mark, element);
    element.addEventListener("mouseenter", () => tell("enter"));
    element.addEventListener("mouseleave", () => tell("leave"));
    element.addEventListener("wheel", () => tell("leave"), { passive: true });
    // xterm would start a selection here.
    element.addEventListener("mousedown", (event) => event.stopPropagation());
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      tell("click");
    });
    this.redraw(mark);
  }

  private redraw(mark: CommandMark): void {
    const element = mark.decoration?.element;
    if (!element) return;
    const own = element.className
      .split(" ")
      .filter((name) => name.startsWith("xterm"))
      .join(" ");
    element.className = `${own} ${look(mark, this.jumpedTo?.mark === mark)}`;
    element.setAttribute("role", "img");
    element.setAttribute("aria-label", this.options.label(mark));
  }
}
