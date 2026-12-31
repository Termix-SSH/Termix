import { randomBytes } from "node:crypto";
import { typedHook, type HookShell, type TypedShell } from "./shell-hooks.js";

/** Output has to be quiet this long before the prompt counts as waiting. */
const QUIET_MS = 150;
/** No prompt by then: the shell is left alone. */
const PROMPT_WAIT_MS = 10_000;
/** Someone is already typing: a little longer, then their keys go first. */
const TYPING_WAIT_MS = 1_500;
/** The hook did not answer: whatever was held back is shown. */
const ANSWER_WAIT_MS = 4_000;
const MAX_HELD = 256 * 1024;
const TAIL = 4096;

/** What ends a line a shell waits on: $ # % > and the arrows of themes. */
const PROMPT_END = /[$#%>❯➜»λ]\s*$/;
const OWN_MARKS = /\x1b\](?:133|633);[ABCDP](?:[;\x07]|\x1b\\)/;
const ALT_SCREEN = /\x1b\[\?(?:1049|1047|47)h/;
const BRACKETED_PASTE = /\x1b\[\?2004([hl])/g;
const STRIP =
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9:;<=>?]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[@-Z\\^_=>]/g;

export type SetupResult =
  | "ready"
  /** The server sends its own marks. */
  | "own-marks"
  /** tmux, screen or an editor has the whole screen. */
  | "full-screen"
  | "no-prompt"
  | "no-answer"
  | "other-shell"
  | "closed";

interface ShellSetupOptions {
  /** PowerShell started with its hook, so it is only waited for. */
  shell: HookShell;
  write: (data: string) => void;
  /** Shows output that was held back. */
  show: (text: string) => void;
  onDone: (result: SetupResult) => void;
  nonce?: string;
}

/**
 * Types the hook at a new shell's first prompt and keeps the typing off the
 * screen: from the first echoed character to the mark the hook ends with,
 * output is held back, and then the old prompt is wiped so the new one takes
 * its place. If anything looks different from a waiting prompt it stays away.
 */
export class ShellSetup {
  private state: "waiting" | "typed" | "done" = "waiting";
  private tail = "";
  private held = "";
  private keys: string[] = [];
  private quiet: NodeJS.Timeout | null = null;
  private limit: NodeJS.Timeout;
  private tried = new Set<TypedShell>();
  private readonly nonce: string;

  constructor(private readonly options: ShellSetupOptions) {
    this.nonce = options.nonce ?? randomBytes(8).toString("hex");
    this.limit = setTimeout(() => this.finish("no-prompt"), PROMPT_WAIT_MS);
  }

  /** Takes the shell's output and gives back what to show of it now. */
  output(text: string): string {
    if (this.state === "done") return text;
    if (this.state === "typed") {
      this.held += text;
      this.readAnswer();
      return "";
    }
    this.tail = (this.tail + text).slice(-TAIL);
    const marked = OWN_MARKS.test(this.tail);
    if (marked && this.options.shell !== "powershell") this.finish("own-marks");
    else if (ALT_SCREEN.test(this.tail)) this.finish("full-screen");
    else {
      if (this.quiet) clearTimeout(this.quiet);
      this.quiet = setTimeout(() => this.onQuiet(), QUIET_MS);
    }
    return text;
  }

  /** True when the keys were kept, to be sent once the hook is in. */
  input(data: string): boolean {
    if (this.state === "done") return false;
    // PowerShell asks the terminal for the cursor and waits for the answer.
    if (this.options.shell === "powershell" && data.startsWith("\x1b"))
      return false;
    if (this.state === "waiting" && this.keys.length === 0) {
      clearTimeout(this.limit);
      this.limit = setTimeout(() => this.finish("no-prompt"), TYPING_WAIT_MS);
    }
    this.keys.push(data);
    return true;
  }

  close(): void {
    if (this.state !== "done") this.finish("closed");
  }

  private onQuiet(): void {
    if (this.state !== "waiting") return;
    const { shell } = this.options;
    if (shell === "powershell") {
      if (OWN_MARKS.test(this.tail)) this.finish("ready");
    } else if (atPrompt(this.tail)) this.type(shell);
  }

  private type(shell: TypedShell): void {
    this.state = "typed";
    this.tried.add(shell);
    clearTimeout(this.limit);
    this.limit = setTimeout(() => this.finish("no-answer"), ANSWER_WAIT_MS);
    this.options.write(typedHook(shell, this.nonce));
  }

  private readAnswer(): void {
    const start = this.held.indexOf(`\x1b]633;tmx;${this.nonce};`);
    const end = start < 0 ? -1 : this.held.indexOf("\x07", start);
    if (end < 0) {
      if (this.held.length > MAX_HELD) this.finish("no-answer");
      return;
    }
    const [, , , versions = "", lines = ""] = this.held
      .slice(start, end)
      .split(";");
    const rest = this.held.slice(end + 1);
    const shell = shellOf(versions);
    if (shell && !this.tried.has(shell)) {
      // .bashrc started another shell, like "exec fish".
      this.held = rest;
      this.type(shell);
      return;
    }
    const up = Math.min(Math.max(parseInt(lines, 10) || 0, 0), 20);
    this.held = `\r${up ? `\x1b[${up}A` : ""}\x1b[J${rest}`;
    this.finish(shell ? "ready" : "other-shell");
  }

  private finish(result: SetupResult): void {
    this.state = "done";
    clearTimeout(this.limit);
    if (this.quiet) clearTimeout(this.quiet);
    const held = this.held;
    this.held = "";
    this.tail = "";
    if (held && result !== "closed") this.options.show(held);
    this.options.onDone(result);
    const keys = this.keys.join("");
    this.keys = [];
    if (keys && result !== "closed") this.options.write(keys);
  }
}

function shellOf(versions: string): TypedShell | null {
  const [bash, zsh, fish] = versions.split("/");
  if (bash) return "bash";
  if (zsh) return "zsh";
  return fish ? "fish" : null;
}

/** Whether the output so far ends in a shell waiting for a command. */
export function atPrompt(output: string): boolean {
  let pasteMode = "";
  for (const found of output.matchAll(BRACKETED_PASTE)) pasteMode = found[1];
  if (pasteMode === "h") return true;
  const plain = output.replace(STRIP, "");
  const line = plain.slice(
    Math.max(plain.lastIndexOf("\n"), plain.lastIndexOf("\r")) + 1,
  );
  return PROMPT_END.test(line);
}
