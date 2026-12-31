import type { Terminal } from "@xterm/xterm";
import type { EndedCommand } from "../../terminal-tools/watch/match";
import {
  CommandMarks,
  type CommandMark,
  type MarkEvent,
} from "./command-marks";
import { TypedLine } from "./typed-line";
import {
  readFolderUrl,
  readOsc777,
  readOsc9,
  readOsc99,
  readPlainFolder,
  readPromptMark,
  type PromptMark,
  type ShellFolder,
} from "./osc";

/** A program can't send messages faster than this. */
const MESSAGE_GAP_MS = 3_000;
const MESSAGES_PER_TEN_MINUTES = 20;

interface TrackerOptions {
  /** The names and addresses the host is known by. */
  hostNames: () => string[];
  /** The first mark: the terminal makes room for them. */
  onFirstMark: () => void;
  onCommandEnd: (command: EndedCommand) => void;
  /** A command starts, with its text when the screen shows it clearly. */
  onCommandStart?: (text: string | null) => void;
  /** A program asked for a notification, as clean text. */
  onMessage: (text: string) => void;
  onMark: (event: MarkEvent, mark: CommandMark, element: HTMLElement) => void;
  label: (mark: CommandMark) => string;
  now?: () => number;
}

/** Listens to one terminal for its commands, folder and messages. */
export class ShellTracker {
  readonly marks: CommandMarks;
  readonly typed: TypedLine;
  private running: number | null = null;
  private current: ShellFolder | null = null;
  private startFolder: string | null = null;
  /** The name the server's own shell gives itself. */
  private ownHost: string | null = null;
  private entered = false;
  private replaying = false;
  /** A command was marked at least once, so the marks have their room. */
  marked = false;
  private sent: number[] = [];
  private readonly now: () => number;
  private readonly undo: Array<{ dispose(): void }>;

  constructor(
    private readonly term: Terminal,
    private readonly options: TrackerOptions,
  ) {
    this.now = options.now ?? Date.now;
    // xterm draws nothing beside a line without it.
    term.options.allowProposedApi = true;
    this.marks = new CommandMarks(term, options);
    this.typed = new TypedLine(term);
    const { parser } = term;
    this.undo = [
      parser.registerOscHandler(133, (data) => this.onMark(data)),
      parser.registerOscHandler(633, (data) =>
        data.startsWith("P;Cwd=")
          ? this.onFolder(
              readPlainFolder(
                data
                  .slice(6)
                  .replace(/\\x([0-9a-f]{2})/gi, (_all, hex: string) =>
                    String.fromCharCode(parseInt(hex, 16)),
                  )
                  .replace(/\\\\/g, "\\"),
              ),
            )
          : this.onMark(data),
      ),
      parser.registerOscHandler(7, (data) =>
        this.onFolder(readFolderUrl(data)),
      ),
      parser.registerOscHandler(9, (data) => {
        const read = readOsc9(data);
        if (!read) return true;
        return "folder" in read
          ? this.onFolder(read.folder)
          : this.onMessage(read.message);
      }),
      parser.registerOscHandler(99, (data) => this.onMessage(readOsc99(data))),
      parser.registerOscHandler(777, (data) =>
        this.onMessage(readOsc777(data)),
      ),
    ];
  }

  /**
   * The folder the shell waits in, or null when it is not known: nothing was
   * said, a command runs, or the shell is on another machine.
   */
  folder(): string | null {
    // A full screen program, tmux among them, says nothing about its folder.
    const covered = this.term.buffer.active.type === "alternate";
    if (this.running !== null || !this.current || covered) return null;
    const { host, path } = this.current;
    return this.isOwn(host) ? path : null;
  }

  /** The folder, when it is another than the one the shell started in. */
  movedTo(): string | null {
    const folder = this.folder();
    return folder === this.startFolder ? null : folder;
  }

  /** Whether the shell said anything about its folder. */
  knowsFolders(): boolean {
    return this.current !== null;
  }

  /**
   * Writes output from before a reattach. It draws its marks again, but
   * nothing in it is news.
   */
  writeReplay(write: () => void): void {
    this.term.write("", () => {
      this.marks.clear();
      this.replaying = true;
    });
    write();
    this.term.write("", () => {
      this.replaying = false;
    });
  }

  /** A new shell: what the old one said no longer counts. */
  restart(): void {
    this.entered = false;
    // After what the old shell still has to draw.
    this.term.write("", () => {
      if (this.running !== null) this.marks.onEnd(null, null);
      this.running = null;
      this.current = null;
      this.startFolder = null;
      this.ownHost = null;
    });
  }

  /** Whatever comes after the first Enter can be from another machine. */
  noteInput(data: string): void {
    if (data.includes("\r")) this.entered = true;
    this.typed.noteInput(data);
    this.marks.leaveJump();
  }

  dispose(): void {
    for (const item of this.undo) item.dispose();
    this.marks.clear();
    this.typed.drop();
  }

  private isOwn(host: string): boolean {
    if (!host || host === "localhost" || host === this.ownHost) return true;
    return this.options.hostNames().some((name) => name.toLowerCase() === host);
  }

  private onFolder(folder: ShellFolder | null): boolean {
    if (!folder) return true;
    if (folder.host && !this.ownHost && !this.entered && !this.replaying) {
      this.ownHost = folder.host;
    }
    if (this.startFolder === null && !this.entered && !this.replaying) {
      this.startFolder = folder.path;
    }
    this.current = folder;
    return true;
  }

  private onMark(data: string): boolean {
    const mark = readPromptMark(data);
    if (mark) this.take(mark);
    return true;
  }

  private take(mark: PromptMark): void {
    if (mark.kind === "prompt") {
      this.running = null;
      this.marks.onPrompt();
      this.typed.onPrompt();
    } else if (mark.kind === "output") {
      const text = this.typed.take();
      if (this.running === null && !this.replaying) {
        this.options.onCommandStart?.(text);
      }
      this.running ??= this.now();
      this.marks.onOutput(this.running);
      if (!this.marked && this.marks.has()) {
        this.marked = true;
        // Not while xterm is still reading this output.
        setTimeout(this.options.onFirstMark, 0);
      }
    } else if (mark.kind === "end" && this.running !== null) {
      const ms = this.now() - this.running;
      this.running = null;
      this.marks.onEnd(mark.exit, this.replaying ? null : ms);
      if (!this.replaying) this.options.onCommandEnd({ exit: mark.exit, ms });
    }
  }

  private onMessage(text: string | null): boolean {
    if (!text || this.replaying) return true;
    const now = this.now();
    this.sent = this.sent.filter((at) => now - at < 600_000);
    const last = this.sent[this.sent.length - 1] ?? -Infinity;
    if (
      now - last < MESSAGE_GAP_MS ||
      this.sent.length >= MESSAGES_PER_TEN_MINUTES
    ) {
      return true;
    }
    this.sent.push(now);
    this.options.onMessage(text);
    return true;
  }
}
