import { pluginFetch, pluginWsUrl } from "@/lib/plugin-transport";
import type { SessionRecording } from "@/types/session-recording/live";
import { readRecording } from "./live";

const ID = "session-recording";
const ANSWER_MS = 10_000;
const MAX_CHUNK = 64 * 1024;
/** More than this waiting means the server can't keep up. */
const MAX_WAITING = 4 * 1024 * 1024;
const NOT_RECORDED: SessionRecording = { active: false, required: false };

/** Why a session may not open: it has to be recorded, or nobody can tell. */
export type PageRefusal = "recordingRequired" | "recordingUnknown";

export interface PageRecorder {
  output: (text: string) => void;
  input: (text: string) => void;
  resize: (cols: number, rows: number) => void;
  setOn: (on: boolean) => void;
  end: () => void;
}

interface PageSubject {
  /** What the recording is listed as. */
  target: string;
  cols: number;
  rows: number;
}

interface PageEvents {
  onRecording: (recording: SessionRecording) => void;
  /** It has to be recorded and can't go on, so the session has to end. */
  onRefused: () => void;
}

async function readPolicy(): Promise<{ on: boolean; required: boolean }> {
  const response = await pluginFetch(ID, "/policy");
  const body = (await response.json()) as Record<string, unknown>;
  // The feature is turned off, which is not the same as a server being down.
  if (response.status === 503 && body.pluginId === ID) {
    return { on: false, required: false };
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return { on: body.on === true, required: body.required === true };
}

/**
 * Records a session that only this page sees, like a serial port opened by
 * the browser, by sending what happens to the server. Resolves once it is
 * known whether the session is recorded, or with why it may not open.
 */
export async function recordFromPage(
  subject: PageSubject,
  events: PageEvents,
): Promise<PageRecorder | PageRefusal> {
  let policy: { on: boolean; required: boolean };
  try {
    policy = await readPolicy();
  } catch {
    return "recordingUnknown";
  }

  let { cols, rows } = subject;
  let state = { ...NOT_RECORDED, required: policy.required };
  let socket: WebSocket | null = null;
  let ended = false;
  let accepted = false;

  const show = (next: SessionRecording) => {
    state = next;
    if (!ended) events.onRecording(next);
  };
  const send = (message: object) => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_WAITING) return socket.close();
    socket.send(JSON.stringify(message));
  };
  const sendText = (type: "output" | "input", text: string) => {
    if (!state.active) return;
    for (let at = 0; at < text.length; at += MAX_CHUNK) {
      send({ type, data: text.slice(at, at + MAX_CHUNK) });
    }
  };

  /** False when the server did not take the session. */
  const open = async (): Promise<boolean> => {
    const target = await pluginWsUrl(ID, "/upload").catch(() => null);
    if (!target || ended) return false;
    const opened = new WebSocket(target.url, target.protocols);
    socket = opened;
    return new Promise((resolve) => {
      const timer = setTimeout(() => opened.close(), ANSWER_MS);
      opened.onopen = () =>
        send({ type: "start", target: subject.target, cols, rows });
      opened.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as { type?: string };
        // An error is followed by a close.
        if (message.type !== "recording") return;
        clearTimeout(timer);
        accepted = true;
        show(readRecording(message));
        resolve(true);
      };
      opened.onclose = () => {
        clearTimeout(timer);
        if (socket === opened) socket = null;
        resolve(false);
        if (ended) return;
        if (state.active) show({ ...state, active: false, cutShort: "lost" });
        if (accepted && state.required) events.onRefused();
      };
    });
  };

  if (policy.on) {
    const taken = await open();
    if (!taken) {
      if (policy.required) return "recordingRequired";
      show({ ...NOT_RECORDED, cutShort: "failed" });
    }
  }

  return {
    output: (text) => sendText("output", text),
    input: (text) => sendText("input", text),
    resize(nextCols, nextRows) {
      cols = nextCols;
      rows = nextRows;
      send({ type: "resize", cols, rows });
    },
    setOn(on) {
      if (socket) return send({ type: "record", on });
      if (!on || ended) return;
      void open().then((taken) => {
        if (taken) send({ type: "record", on });
        else show({ ...state, active: false, cutShort: "failed" });
      });
    },
    end() {
      if (ended) return;
      ended = true;
      send({ type: "end" });
      socket?.close();
    },
  };
}
