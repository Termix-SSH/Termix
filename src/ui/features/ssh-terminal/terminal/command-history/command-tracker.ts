const SENSITIVE_PATTERNS = [
  /\bpassw(or)?d\b/i,
  /\bsecret\b/i,
  /\btoken\b/i,
  /\bapi.?key\b/i,
  /\bPASS(WORD)?=/i,
  /\bAWS_SECRET/i,
  /\bmysql\b.*-p/i,
  /\bsudo\s+-S\b/,
  /\bhtpasswd\b/i,
  /\bsshpass\b/i,
  /\bcurl\b.*-u\s/i,
  /\bexport\b.*(?:PASSWORD|SECRET|TOKEN|KEY)=/i,
];

type EscapeState = "none" | "esc" | "csi" | "ss3";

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

export function isSensitiveCommand(command: string): boolean {
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(command));
}

export interface CommandTrackerOptions {
  /** History is kept only while this is true and there is a host. */
  enabled: () => boolean;
  hostId: () => number | undefined;
  save: (hostId: number, command: string) => Promise<unknown>;
  onCommandExecuted?: (command: string) => void;
  /** Any line submitted, also with history off. Not a typed password. */
  onLineSubmitted?: (line: string) => void;
  /** True while the terminal waits for a password, so it is never kept. */
  isPasswordInput?: () => boolean;
  /** True while a full-screen app like tmux or vim owns the keys. */
  isFullScreen?: () => boolean;
}

/** Follows what the user types to know the command line and keep history. */
export class CommandTracker {
  private current = "";
  private escape: EscapeState = "none";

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
        const command = this.current.trim();
        this.current = "";
        if (o.isPasswordInput?.()) continue;
        if (command.length > 0) o.onLineSubmitted?.(command);
        const hostId = o.hostId();
        if (command.length > 0 && o.enabled() && hostId) {
          if (!isSensitiveCommand(command)) {
            o.save(hostId, command).catch((error) => {
              console.error("Failed to save command to history:", error);
            });
          }
          o.onCommandExecuted?.(command);
        }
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
      if (charCode >= 32 && charCode <= 126) this.current += char;
    }
  }

  get command(): string {
    return this.current;
  }

  set command(value: string) {
    this.current = value;
  }
}
