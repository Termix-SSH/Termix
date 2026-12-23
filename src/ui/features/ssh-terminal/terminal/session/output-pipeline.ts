import {
  createRedrawGuard,
  highlightTerminalOutput,
  updateControlStringMode,
} from "../../lib/terminal-syntax-highlighter";
import type { TerminalLocalEcho } from "../../lib/terminal-local-echo";

const ALTERNATE_SCREEN_SEQUENCE = /\x1b\[\?(47|1047|1049)([hl])/g;

// Where a command starts and ends, and the folder. The highlighter leaves any
// text with a control string alone, so these are taken out of its way.
const SHELL_MARK = /(\x1b\](?:133|633|7);[^\x07\x1b]*(?:\x07|\x1b\\))/;
const SHELL_MARK_START = /^\x1b\](?:133|633|7);/;

export function updateAlternateScreenMode(
  output: string,
  currentMode: boolean,
): { isActive: boolean; sawSequence: boolean } {
  ALTERNATE_SCREEN_SEQUENCE.lastIndex = 0;
  let isActive = currentMode;
  let sawSequence = false;
  let match: RegExpExecArray | null;
  while ((match = ALTERNATE_SCREEN_SEQUENCE.exec(output)) !== null) {
    sawSequence = true;
    isActive = match[2] === "h";
  }
  return { isActive, sawSequence };
}

interface HighlightSettings {
  syntaxHighlighting?: boolean;
  syntaxHighlightingOptions?: Parameters<typeof highlightTerminalOutput>[1];
}

/**
 * What server output goes through before xterm draws it: local echo is
 * reconciled, and plain shell output gets highlighted. Full-screen apps,
 * control strings and redraws are left exactly as sent.
 */
export class OutputPipeline {
  alternateScreen = false;
  private controlString = false;
  private redrawGuard = createRedrawGuard();
  localEcho: TerminalLocalEcho | null = null;

  constructor(private readonly settings: () => HighlightSettings) {}

  /** A new connection starts outside any full-screen app. */
  reset(): void {
    this.alternateScreen = false;
    this.controlString = false;
  }

  process(data: string): string {
    return this.format(this.applyLocalEcho(data));
  }

  private applyLocalEcho(output: string): string {
    const alt = updateAlternateScreenMode(output, this.alternateScreen);
    if (this.alternateScreen || alt.isActive || alt.sawSequence) {
      if (!this.alternateScreen && alt.isActive) this.localEcho?.reset();
      return output;
    }
    return this.localEcho?.handleOutput(output) ?? output;
  }

  private format(output: string): string {
    const alt = updateAlternateScreenMode(output, this.alternateScreen);
    this.alternateScreen = alt.isActive;
    // Must run for every chunk, including ones we go on to skip, or the
    // control-string state stops tracking the stream.
    const control = updateControlStringMode(output, this.controlString);
    this.controlString = control.isActive;
    const redrawing = this.redrawGuard(output);
    const settings = this.settings();
    if (
      settings.syntaxHighlighting === false ||
      alt.sawSequence ||
      alt.isActive ||
      control.wasActive ||
      control.isActive ||
      redrawing
    ) {
      return output;
    }
    return output
      .split(SHELL_MARK)
      .map((part) =>
        SHELL_MARK_START.test(part)
          ? part
          : highlightTerminalOutput(part, settings.syntaxHighlightingOptions),
      )
      .join("");
  }
}
