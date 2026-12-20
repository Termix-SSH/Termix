import { setFrameLinkedServerUrl } from "@/lib/linked-server";
import { setFrameRemoteHostId } from "@/lib/remote-server-api";

/**
 * A sandboxed frame has no `window.electronAPI`, so `isElectron()` from the
 * plugin SDK said "not desktop" in every framed plugin and their desktop-only
 * parts (the local terminal, ...) never showed. The shell tells the frame
 * whether it runs in the desktop app; mirror that where `isElectron()` looks.
 */
export function markFrameDesktop(available: boolean | undefined): void {
  if (typeof available !== "boolean") return;
  (window as Window & { IS_ELECTRON?: boolean }).IS_ELECTRON = available;
}

/**
 * The SDK's linked server helpers (linkedServerUrl, resolveRemoteHostId,
 * buildOriginWsUrl) can't read the link inside a frame, so they ask the shell,
 * which keeps the session.
 */
export function connectFrameLinkedServer(
  call: (method: string, args: unknown[]) => Promise<unknown>,
): void {
  setFrameLinkedServerUrl(() => call("desktop.remoteServerUrl", []));
  setFrameRemoteHostId((syncId) => call("desktop.remoteHostId", [syncId]));
}
