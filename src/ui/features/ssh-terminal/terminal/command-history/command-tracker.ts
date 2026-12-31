import { stripAnsi } from "@/types/ssh-terminal/password-prompt";

type EscapeState = "none" | "esc" | "csi" | "ss3";

/** The screen answers a key within this, or the line is taken as it is. */
const ECHO_WAIT_MS = 3_000;
/** After the echo, how long the shell has to say that the command started. */
const START_WAIT_MS = 1_000;
const MAX_ECHO = 64 * 1024;
/** A paste with more lines than this is mostly text, not commands. */
const MAX_PENDING = 50;

/**
 * Steps through an escape sequence: CSI (ESC [ ... final byte), SS3
 * (ESC O x, arrow keys in application mode) or ESC plus one key (Alt+key).
 */
function nextEscapeState(state: EscapeState, charCode: number): EscapeState {
  if (state === "esc") {
    if (charCode === 91) return "csi";
    if (charCode === 79) return "ss3";
    return "none";
  }
  if (state === "csi") {
    return charCode >= 0x40 && charCode <= 0x7e ? "none" : "csi";
  }
  return "none";
}

/** Every key of the line came back, in order. A password never does. */
function wasShown(line: string, echo: string): boolean {
  const shown = stripAnsi(echo);
  let at = 0;
  for (const char of line) {
    if (char === " ") continue;
    at = shown.indexOf(char, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

export interface CommandTrackerOptions {
  /** History is kept only while this is true and there is a host. */
  enabled: () => boolean;
  hostId: () => number | undefined;
  /** The server decides what is kept, and answers whether this line was. */
  save: (hostId: number, command: string) => Promise<boolean>;
  /** A line the history has now. */
  onCommandSaved?: (command: string) => void;
  /** Any line submitted, also with history off. Not a typed password. */
  onLineSubmitted?: (line: string) => void;
  /** True while the terminal waits for a password, so it is never kept. */
  isPasswordInput?: () => boolean;
  /** True while a full-screen app like tmux or vim owns the keys. */
  isFullScreen?: () => boolean;
  /** True when commandStarted() will tell what the shell runs. */
  readsScreen?: () => boolean;
}

interface SubmittedLine {
  line: string;
  echo: string;
  readsScreen: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/** Follows what the user types to know the command line and keep history. */
export class CommandTracker {
  private current = "";
  private escape: EscapeState = "none";
  /** What the server sent since the first key of the line. */
  private echo = "";
  /** Submitted, and not yet seen on the screen. */
  private pending: SubmittedLine[] = [];
  /** Seen, and the shell is about to say what it runs. */
  private starting: SubmittedLine | null = null;

  constructor(private readonly options: CommandTrackerOptions) {}

  track(data: string): void {
    const o = this.options;
    // Keys typed into tmux, vim or less are not a shell command line.
    if (o.isFullScreen?.()) {
      this.current = "";
      this.escape = "none";
      return;
    }
    for (let i = 0; i < data.length; i++) {
      const char = data[i];
      const charCode = char.charCodeAt(0);
      if (charCode === 27) {
        this.escape = "esc";
        continue;
      }
      if (this.escape !== "none") {
        this.escape = nextEscapeState(this.escape, charCode);
        continue;
      }
      if (charCode === 13 || charCode === 10) {
        const line = this.current;
        this.current = "";
        if (!o.isPasswordInput?.()) this.submit(line);
        this.echo = "";
        continue;
      }
      if (charCode === 8 || charCode === 127) {
        this.current = this.current.slice(0, -1);
        continue;
      }
      if (charCode === 3 || charCode === 4 || charCode === 21) {
        this.current = "";
        continue;
      }
      if (charCode >= 32 && charCode <= 126) {
        // Whatever was printed before this line says nothing about its echo.
        if (!this.current) this.echo = "";
        this.current += char;
      }
    }
  }

  /** What the server sent, before anything is done to it. */
  output(data: string): void {
    const waiting = this.pending[0];
    if (!waiting) {
      if (this.current) this.echo = (this.echo + data).slice(-MAX_ECHO);
      return;
    }
    const newline = data.indexOf("\n");
    waiting.echo += newline < 0 ? data : data.slice(0, newline);
    if (waiting.echo.length > MAX_ECHO) this.settle();
    if (newline < 0) return;
    this.settle();
    this.output(data.slice(newline + 1));
  }

  /** The shell runs a command. `text` is what the screen says it is. */
  commandStarted(text: string | null): void {
    const { starting } = this;
    if (!starting) return;
    this.starting = null;
    clearTimeout(starting.timer);
    // A screen that lacks what was typed was read wrong.
    const typed = starting.line.trim().split(/\s+/)[0] ?? "";
    this.commit(text?.trim() && text.includes(typed) ? text : starting.line);
  }

  dispose(): void {
    for (const { timer } of this.pending) clearTimeout(timer);
    if (this.starting) clearTimeout(this.starting.timer);
    this.pending = [];
    this.starting = null;
  }

  private submit(line: string): void {
    if (this.pending.length >= MAX_PENDING) return;
    // One line at a time: a paste of several is not matched to the screen.
    const alone = this.pending.length === 0 && !this.starting;
    const readsScreen = alone && this.options.readsScreen?.() === true;
    if (!line.trim() && !readsScreen) return;
    this.pending.push({
      line,
      readsScreen,
      echo: this.echo,
      timer: setTimeout(() => this.settle(), ECHO_WAIT_MS),
    });
  }

  private settle(): void {
    const sent = this.pending.shift();
    if (!sent) return;
    clearTimeout(sent.timer);
    if (!wasShown(sent.line, sent.echo)) return;
    if (!sent.readsScreen) {
      this.commit(sent.line);
      return;
    }
    this.starting = sent;
    sent.timer = setTimeout(() => this.commandStarted(null), START_WAIT_MS);
  }

  private commit(line: string): void {
    const o = this.options;
    const command = line.trim();
    if (!command) return;
    o.onLineSubmitted?.(command);
    const hostId = o.hostId();
    if (!o.enabled() || !hostId) return;
    // As typed: the server skips a line that starts with a space.
    o.save(hostId, line.trimEnd())
      .then((saved) => {
        if (saved) o.onCommandSaved?.(command);
      })
      .catch((error) => {
        console.error("Failed to save command to history:", error);
      });
  }

  get command(): string {
    return this.current;
  }

  set command(value: string) {
    this.current = value;
  }
}
