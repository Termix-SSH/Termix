import type React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-hooks.ts";
import {
  copyImageToClipboard,
  readFromClipboard,
  readImageFromClipboard,
} from "@/lib/clipboard";
import { bringCopiedFiles } from "./copied-files.ts";
import type { GuacamoleDisplayHandle } from "./GuacamoleDisplay.tsx";
import { NOTHING } from "./local-paste.ts";
import type { MonitorChoice, MonitorWindows } from "./monitor-windows.ts";
import { pictureBlob, savePicture } from "./screenshot.ts";
import {
  MAX_TYPED,
  signOutOfWindows,
  typeAsKeys,
  type useSessionRecording,
} from "./session-actions.ts";
import type { CopiedFiles } from "./session-clipboard.ts";
import { KEYSYM, type ToolbarProtocol } from "./toolbar-items.ts";
import type { useStickyKeys } from "./toolbar-keys.ts";

interface ToolbarActionOptions {
  displayRef: React.RefObject<GuacamoleDisplayHandle | null>;
  protocol: ToolbarProtocol;
  /** Names a saved screenshot. */
  host: string;
  keys: Pick<ReturnType<typeof useStickyKeys>, "sendKey" | "releaseLatched">;
  recording: ReturnType<typeof useSessionRecording>;
  monitorWindows?: MonitorWindows;
}

/** The toolbar buttons that take more than one call, and say how they went. */
export function useToolbarActions({
  displayRef,
  protocol,
  host,
  keys: { sendKey, releaseLatched },
  recording,
  monitorWindows,
}: ToolbarActionOptions) {
  const { t } = useTranslation();
  const confirm = useConfirm();

  const signOut = async () => {
    const ok = await confirm({
      title: t("remoteDesktop.toolbar.logoffConfirm"),
      confirmLabel: t("remoteDesktop.toolbar.items.logoff"),
      destructive: true,
    });
    if (!ok) return;
    releaseLatched();
    await signOutOfWindows(sendKey, KEYSYM.meta);
  };

  const toggleRecording = async () => {
    if (recording.forced && recording.recording) {
      toast.info(t("remoteDesktop.toolbar.recordRequired"));
      return;
    }
    const was = recording.recording;
    if (!(await recording.toggle())) {
      toast.error(t("remoteDesktop.toolbar.recordFailed"));
      return;
    }
    if (was) toast.success(t("remoteDesktop.toolbar.recordStopped"));
  };

  const paste = () => {
    const display = displayRef.current;
    if (!display?.isConnected()) return;
    releaseLatched();
    void (async () => {
      try {
        const text = await readFromClipboard();
        const picture = text ? null : await readImageFromClipboard();
        if (!text && !picture) throw new Error();
        if (displayRef.current !== display) return;
        display.paste({ ...NOTHING, text, picture });
      } catch {
        toast.error(t("remoteDesktop.toolbar.pasteUnavailable"));
      }
    })();
  };

  const typeClipboard = async () => {
    const display = displayRef.current;
    if (!display?.isConnected()) return;
    releaseLatched();
    const text = await readFromClipboard().catch(() => "");
    if (!text || text.length > MAX_TYPED) {
      toast.error(
        t(
          text
            ? "remoteDesktop.toolbar.typeTooLong"
            : "remoteDesktop.toolbar.pasteUnavailable",
          { max: MAX_TYPED },
        ),
      );
      return;
    }
    await typeAsKeys(display.sendKey, text, {
      shift: protocol === "vnc" || protocol === "ard",
      going: () => displayRef.current?.isConnected() === true,
    });
  };

  const bringFiles = async (copied: CopiedFiles) => {
    const display = displayRef.current;
    if (!display) return;
    const where = await bringCopiedFiles(copied, display.readCopied(copied));
    if (where === "clipboard") {
      toast.success(t("remoteDesktop.clipboard.filesHere"));
    }
  };

  const addMonitor = (choice?: MonitorChoice) => {
    if (monitorWindows?.add(choice)) return;
    toast.error(t("remoteDesktop.monitors.blocked"));
  };

  const saveScreenshot = async () => {
    const picture = displayRef.current?.picture();
    if (!picture) return;
    try {
      await savePicture(picture, host);
    } catch {
      toast.error(t("remoteDesktop.toolbar.screenshotFailed"));
    }
  };

  const copyScreenshot = async () => {
    const picture = displayRef.current?.picture();
    if (!picture) return;
    if (await copyImageToClipboard(pictureBlob(picture))) {
      toast.success(t("remoteDesktop.toolbar.screenshotCopied"));
      return;
    }
    toast.error(
      t(
        window.isSecureContext
          ? "remoteDesktop.toolbar.screenshotFailed"
          : "remoteDesktop.toolbar.screenshotNeedsHttps",
      ),
    );
  };

  return {
    signOut,
    toggleRecording,
    paste,
    typeClipboard,
    bringFiles,
    addMonitor,
    saveScreenshot,
    copyScreenshot,
  };
}
