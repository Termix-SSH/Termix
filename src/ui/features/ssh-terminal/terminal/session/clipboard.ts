import { toast } from "sonner";
import type { TerminalSession } from "./terminal-session";
import { copyToClipboard, readFromClipboard } from "@/lib/clipboard";
import { isElectron } from "@/lib/electron";

export interface SessionClipboard {
  writeTextToClipboard: (text: string) => Promise<boolean>;
  readTextFromClipboard: () => Promise<string>;
}

/** Clipboard calls that say why they failed. */
export function sessionClipboard(s: TerminalSession): SessionClipboard {
  return {
    writeTextToClipboard: async (text) => {
      const ok = await copyToClipboard(text);
      if (!ok) toast.error(s.t("terminal.clipboardWriteFailed"));
      return ok;
    },
    readTextFromClipboard: async () => {
      const text = await readFromClipboard();
      if (!text && window.location.protocol !== "https:" && !isElectron()) {
        toast.error(s.t("terminal.clipboardHttpWarning"));
      }
      return (await confirmPaste(s, text)) ? text : "";
    },
  };
}

export async function confirmPaste(
  s: TerminalSession,
  text: string,
): Promise<boolean> {
  if (!/[\r\n]/.test(text) || s.term?.modes.bracketedPasteMode) return true;
  const socket = s.ws;
  const ok = await s.env.confirm({
    title: s.t("terminal.pasteLinesTitle"),
    destructive: false,
    description: s.t("terminal.pasteLinesHint"),
    confirmLabel: s.t("terminalTools.menu.paste"),
    cancelLabel: s.t("common.cancel"),
  });
  return ok && !s.disposed && s.ws === socket && s.state.isConnected;
}
