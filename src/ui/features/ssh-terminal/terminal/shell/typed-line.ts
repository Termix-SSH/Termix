import type { IMarker, Terminal } from "@xterm/xterm";

/**
 * Reads a command off the screen, from where the first key was typed at a
 * prompt to where its output starts. That also has what Tab completed and
 * what came from the shell's own history.
 */
export class TypedLine {
  private start: { marker: IMarker; column: number; cols: number } | null =
    null;
  private atPrompt = false;

  constructor(private readonly term: Terminal) {}

  onPrompt(): void {
    this.drop();
    this.atPrompt = true;
  }

  noteInput(data: string): void {
    // Ctrl+L moves the line somewhere else.
    if (data.includes("\x0c")) {
      this.drop();
      this.atPrompt = false;
      return;
    }
    if (!this.atPrompt || this.start || data === "\r") return;
    const buffer = this.term.buffer.active;
    if (buffer.type !== "normal") return;
    const marker = this.term.registerMarker(0);
    if (!marker) return;
    this.start = { marker, column: buffer.cursorX, cols: this.term.cols };
  }

  /** Whether the next command can be read. */
  get known(): boolean {
    return this.start !== null && this.start.cols === this.term.cols;
  }

  /** The command, now that its output starts. Null when it is not clear. */
  take(): string | null {
    const start = this.known ? this.start! : null;
    const text = start ? this.read(start.marker.line, start.column) : null;
    this.drop();
    this.atPrompt = false;
    return text;
  }

  drop(): void {
    this.start?.marker.dispose();
    this.start = null;
  }

  private read(first: number, column: number): string | null {
    const buffer = this.term.buffer.normal;
    const end = buffer.baseY + buffer.cursorY;
    if (first < 0 || end <= first) return null;
    let text = "";
    for (let row = first; row < end; row++) {
      const line = buffer.getLine(row);
      if (!line) return null;
      // Several lines at once have the shell's own marks between them.
      if (row > first && !line.isWrapped) return null;
      const wrapsOn = row + 1 < end && !!buffer.getLine(row + 1)?.isWrapped;
      let part = line.translateToString(!wrapsOn, row === first ? column : 0);
      // A prompt on the right side of the line.
      const reachesEdge =
        line.translateToString(true).length >= this.term.cols - 1;
      if (!wrapsOn && reachesEdge) {
        part = part.replace(/\s{2,}\S.*$/, "");
      }
      text += part;
    }
    return text;
  }
}
