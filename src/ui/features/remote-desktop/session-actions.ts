import type { ShareTarget } from "@/features/session-sharing/sharing-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePluginApi } from "@/app-api";
import { wait } from "@/lib/wait";
import { textToKeysyms } from "./guacamole-soft-keyboard.ts";
import type { SessionRecording } from "@/types/session-recording/live";

/** Keysyms for printable ASCII are the character codes. */
export const ENTER_KEYSYM = 0xff0d;
const R_KEYSYM = 0x0072;

type SendKey = (key: number, pressed: boolean) => void;

/** Presses and releases each character of plain ASCII text. */
export function typeText(sendKey: SendKey, text: string): void {
  for (const char of text) {
    const key = char.charCodeAt(0);
    sendKey(key, true);
    sendKey(key, false);
  }
}

/** Longer text takes most of a minute to type. */
export const MAX_TYPED = 4000;
const KEY_PACE_MS = 10;
const SHIFT_KEYSYM = 0xffe1;
/** What needs Shift on a US keyboard, which QEMU consoles expect to see. */
const US_SHIFTED = /^[A-Z~!@#$%^&*()_+{}|:"<>?]$/;

/**
 * Types text key by key, for screens a paste does not reach, like a login
 * screen or the console of a virtual machine. RDP and RustDesk press Shift by
 * themselves. Stops when `going` says so.
 */
export async function typeAsKeys(
  sendKey: SendKey,
  text: string,
  { shift, going }: { shift: boolean; going: () => boolean },
): Promise<void> {
  // Copied text often ends in a line break nobody meant to type.
  for (const key of textToKeysyms(text.replace(/\r?\n$/, ""))) {
    if (!going()) return;
    const shifted =
      shift && key < 0x7f && US_SHIFTED.test(String.fromCharCode(key));
    if (shifted) sendKey(SHIFT_KEYSYM, true);
    sendKey(key, true);
    sendKey(key, false);
    if (shifted) sendKey(SHIFT_KEYSYM, false);
    await wait(KEY_PACE_MS);
  }
}

/**
 * Signs out of a Windows session the way a person would: Win+R, then the
 * logoff command. Needs the session open and the desktop showing.
 */
export function signOutOfWindows(
  sendKey: SendKey,
  meta: number,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  sendKey(meta, true);
  sendKey(R_KEYSYM, true);
  sendKey(R_KEYSYM, false);
  sendKey(meta, false);
  return wait(800).then(() => {
    typeText(sendKey, "logoff");
    sendKey(ENTER_KEYSYM, true);
    sendKey(ENTER_KEYSYM, false);
  });
}

/**
 * A linked server from before 27.1 may say it records only in the answer that
 * opened the session.
 */
export function recordingFromToken(answer: {
  recorded?: boolean;
}): SessionRecording | null {
  return answer.recorded ? { active: true, required: false } : null;
}

/**
 * Whether the session can be recorded from the toolbar, and a toggle. What the
 * session itself says wins over what the server answered when it opened.
 */
export function useSessionRecording(
  sessionId: string | null | undefined,
  live?: SessionRecording | null,
) {
  // The client can be a new object each render; only the session id matters.
  const apiRef = useRef(usePluginApi());
  const [state, setState] = useState({
    available: false,
    recording: false,
    forced: false,
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sessionId) {
      setState({ available: false, recording: false, forced: false });
      return;
    }
    let cancelled = false;
    void apiRef.current
      .get<{ available: boolean; recording: boolean; forced?: boolean }>(
        `sessions/${encodeURIComponent(sessionId)}/recording`,
      )
      .then(({ data }) => {
        if (!cancelled) setState({ ...data, forced: data.forced === true });
      })
      .catch(() => {
        if (!cancelled) {
          setState({ available: false, recording: false, forced: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const active = live ? live.active : state.recording;
  const toggle = useCallback(async (): Promise<boolean> => {
    if (!sessionId || busy) return false;
    setBusy(true);
    try {
      const { data } = await apiRef.current.post<{ recording: boolean }>(
        `sessions/${encodeURIComponent(sessionId)}/recording`,
        { on: !active },
      );
      setState((current) => ({ ...current, recording: data.recording }));
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }, [active, busy, sessionId]);

  return {
    ...state,
    recording: active,
    forced: live ? live.required : state.forced,
    busy,
    toggle,
  };
}

/** Null until the server named the session. */
export function sessionShareTarget({
  sessionId,
  ...target
}: Omit<ShareTarget, "sessionId"> & {
  sessionId: string | null;
}): ShareTarget | null {
  return sessionId ? { ...target, sessionId } : null;
}
