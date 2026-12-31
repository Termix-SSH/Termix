import { useCallback, useEffect, useState, type Ref } from "react";
import type { TerminalHandle } from "./terminal/terminal-types";
import {
  registerSession,
  setActiveSession,
  updateSession,
  type TerminalSessionInfo,
} from "./session-registry";
import { assignRef } from "@/lib/assign-ref";

/**
 * Keeps a tab's terminal in the session registry, so sending to a terminal,
 * broadcasts and the tools menu can reach it. Returns the ref to put on the
 * terminal.
 */
export function useRegisteredSession(
  info: TerminalSessionInfo & { visible: boolean },
  isFocusedPane: boolean,
  handleRef: Ref<TerminalHandle> | undefined,
): (value: TerminalHandle | null) => void {
  const { id, label, hostName, folder, visible } = info;
  const [handle, setHandle] = useState<TerminalHandle | null>(null);
  const trackHandle = useCallback(
    (value: TerminalHandle | null) => {
      assignRef(handleRef, value);
      setHandle(value);
    },
    [handleRef],
  );

  // The handle is rebuilt on each connection change. Registering once keeps
  // the session's place in the list and its focus.
  const hasHandle = !!handle;
  useEffect(() => {
    if (!handle) return;
    return registerSession(info, handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registers once, keeps its place and focus
  }, [hasHandle, id]);

  useEffect(() => {
    if (!handle) return;
    updateSession(id, {
      ref: handle,
      label,
      hostName,
      folder,
      connected: handle.isConnected?.() ?? true,
      visible,
    });
  }, [handle, id, label, visible, hostName, folder]);

  useEffect(() => {
    if (isFocusedPane) setActiveSession(id);
  }, [isFocusedPane, id]);

  return trackHandle;
}
