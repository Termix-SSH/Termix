import { noteCopy } from "@/lib/clipboard-copies";
import type {
  IClipboardProvider,
  ClipboardSelectionType,
} from "@xterm/addon-clipboard";

export class RobustClipboardProvider implements IClipboardProvider {
  private pendingWrite: string | null = null;
  private readonly focusHandler: () => void;

  constructor() {
    this.focusHandler = () => {
      if (this.pendingWrite !== null) {
        const text = this.pendingWrite;
        this.pendingWrite = null;
        if (window.electronClipboard) {
          window.electronClipboard.writeText(text).catch(() => {
            this.pendingWrite = text;
          });
          return;
        }
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text).catch(() => {
            this.pendingWrite = text;
          });
        } else {
          this.pendingWrite = text;
        }
      }
    };
    window.addEventListener("focus", this.focusHandler);
  }

  dispose(): void {
    window.removeEventListener("focus", this.focusHandler);
    this.pendingWrite = null;
  }

  readText(_selection: ClipboardSelectionType): string | Promise<string> {
    if (window.electronClipboard) {
      return window.electronClipboard.readText();
    }
    return navigator.clipboard?.readText?.() ?? "";
  }

  async writeText(
    _selection: ClipboardSelectionType,
    text: string,
  ): Promise<void> {
    noteCopy();
    try {
      if (window.electronClipboard) {
        await window.electronClipboard.writeText(text);
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        this.pendingWrite = text;
      }
    } catch {
      this.pendingWrite = text;
    }
  }
}
