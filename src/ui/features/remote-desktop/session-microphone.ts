/**
 * This computer's microphone in an RDP session. The engine says when a program
 * on the remote computer listens, see the engine's worker/microphone.ts.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type Guacamole from "guacamole-common-js";
import { desktopBridge } from "@/lib/desktop-bridge";
import { createListeners } from "@/lib/listeners";
import { startCapture, type MicrophoneCapture } from "./microphone-capture.ts";
import type { MicrophoneFormat } from "./microphone-pcm.ts";

/** Matches MICROPHONE_OPCODE in the engine. */
export const MICROPHONE_OPCODE = "termix-microphone";
/** Sound on its way that the engine did not answer yet, about a second. */
const MAX_WAITING = 40;
const FIRST_ERROR = 0x100;

export type MicrophoneState =
  /** Nothing on the remote computer listens. */
  | "idle"
  | "asking"
  | "live"
  | "muted"
  /** Waits for a click. */
  | "off"
  | "blocked"
  | "missing"
  | "failed"
  /** Someone else is in the session. */
  | "shared";

export type SessionMicrophone = ReturnType<typeof createSessionMicrophone>;

/**
 * Made once for a tab and kept over a reconnect, so a muted microphone never
 * comes back on by itself.
 */
export function createSessionMicrophone(
  capture = startCapture,
  { shared = false }: { shared?: boolean } = {},
) {
  const listeners = createListeners();
  let state: MicrophoneState = "idle";
  let client: Guacamole.Client | null = null;
  let format: MicrophoneFormat | null = null;
  let muted = false;
  /**
   * Only a click turns it on. On a host someone else shared, they picked the
   * setting and not the person whose voice it is.
   */
  let held = shared;
  let viewOnly = false;
  let open: { stop: () => void; setMuted: (muted: boolean) => void } | null =
    null;
  /** Counts starts and stops, so an old question answered late does nothing. */
  let run = 0;

  const show = (next: MicrophoneState) => {
    if (state === next) return;
    state = next;
    listeners.emit();
  };

  const stop = () => {
    run++;
    open?.stop();
    open = null;
  };

  const start = async () => {
    stop();
    const from = client;
    const wanted = format;
    if (!from || !wanted || viewOnly) return;
    const mine = run;
    show("asking");
    let device: MicrophoneCapture;
    let send: (pcm: Uint8Array) => void = () => {};
    try {
      device = await capture(wanted, {
        // Also silences what was recorded just before the mute.
        onPcm: (pcm) => send(muted ? pcm.fill(0) : pcm),
        onEnded: () => {
          if (mine === run) giveUp("missing");
        },
      });
    } catch (error) {
      if (mine === run) giveUp(reasonOf(error));
      return;
    }
    if (mine !== run) {
      device.stop();
      return;
    }
    const stream = openStream(from, wanted, () => {
      if (mine === run) giveUp("off", false);
    });
    send = stream.send;
    device.setMuted(muted);
    open = {
      setMuted: device.setMuted,
      stop: () => {
        device.stop();
        stream.end();
      },
    };
    held = false;
    show(muted ? "muted" : "live");
  };

  const giveUp = (why: MicrophoneState, hold = true) => {
    stop();
    held ||= hold;
    show(why);
  };

  /** Off until a click, for when it would be a surprise to have it back on. */
  const hold = () => {
    giveUp(format && !viewOnly ? "off" : "idle");
  };

  return {
    subscribe: listeners.subscribe,
    getState: () => state,

    attach(next: Guacamole.Client) {
      stop();
      client = next;
      format = null;
      viewOnly = false;
      show("idle");
    },

    detach(old: Guacamole.Client) {
      if (client !== old) return;
      stop();
      client = null;
      format = null;
      show("idle");
    },

    /** What the engine said: the sound it wants, or why it wants none. */
    wanted([rate, channels, why]: string[]) {
      stop();
      format =
        Number(rate) > 0
          ? { rate: Number(rate), channels: Number(channels) }
          : null;
      if (format) {
        if (viewOnly) return;
        if (held) show("off");
        else void start();
      } else if (why === "shared") {
        held = true;
        show("shared");
      } else {
        show("idle");
      }
    },

    setViewOnly(on: boolean) {
      if (viewOnly === on) return;
      viewOnly = on;
      if (on) hold();
      else if (format) show("off");
    },

    hold,

    /** The button: mute, unmute, or turn on. */
    press() {
      if (open) {
        muted = !muted;
        open.setMuted(muted);
        show(muted ? "muted" : "live");
      } else if (format && !viewOnly && state !== "asking") {
        muted = false;
        void start();
      }
    },
  };
}

/** Sends sound, and leaves some out when the line can't keep up. */
function openStream(
  client: Guacamole.Client,
  { rate, channels }: MicrophoneFormat,
  onClosed: () => void,
) {
  const stream = client.createAudioStream(
    `audio/L16;rate=${rate},channels=${channels}`,
  );
  let waiting = 0;
  let closed = false;
  stream.onack = (status) => {
    if (closed) return;
    if (status.code >= FIRST_ERROR) {
      closed = true;
      onClosed();
      return;
    }
    waiting = Math.max(0, waiting - 1);
  };
  return {
    send(pcm: Uint8Array) {
      if (closed || pcm.length === 0 || waiting >= MAX_WAITING) return;
      waiting++;
      stream.sendBlob(btoa(String.fromCharCode(...pcm)));
    },
    end() {
      if (closed) return;
      closed = true;
      stream.sendEnd();
    },
  };
}

function reasonOf(error: unknown): MicrophoneState {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError") return "missing";
  return "failed";
}

export const useMicrophoneState = (
  microphone: SessionMicrophone,
): MicrophoneState =>
  useSyncExternalStore(microphone.subscribe, microphone.getState);

/** One tab's microphone, off once the desktop app locks. */
export function useSessionMicrophone(
  host: { isShared?: unknown } | null,
): SessionMicrophone {
  const [microphone] = useState(() =>
    createSessionMicrophone(startCapture, { shared: host?.isShared === true }),
  );
  useEffect(
    () => desktopBridge()?.appLock?.onLocked?.(microphone.hold),
    [microphone],
  );
  return microphone;
}
