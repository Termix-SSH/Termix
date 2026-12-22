import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ConsoleLook } from "@/features/docker/components/console-look";
import type { Recording } from "@/types/session-recording/api";
import { getRecordingIndex, recordingSource } from "../recordings-api";
import type { DesktopStage } from "./desktop-stage";
import { desktopParser, parseTerminal, parseText } from "./frames";
import { Playback, type PlaybackState } from "./playback";
import type { TerminalStage } from "./terminal-stage";

const STORED = "termix.recordings.playback";
/** Every line of an old text recording can be scrolled to. */
const TEXT_LINES = 100_000;
const SCROLLBACK = 1000;

interface Choices {
  speed: number;
  skipIdle: boolean;
}

function savedChoices(): Choices {
  try {
    const saved = JSON.parse(localStorage.getItem(STORED) ?? "{}");
    return {
      speed: Number(saved.speed) > 0 ? Number(saved.speed) : 1,
      skipIdle: saved.skipIdle !== false,
    };
  } catch {
    return { speed: 1, skipIdle: true };
  }
}

export function saveChoices(choices: Choices): void {
  try {
    localStorage.setItem(STORED, JSON.stringify(choices));
  } catch {
    // Storage off.
  }
}

export function terminalLook(look: ConsoleLook) {
  return {
    fontFamily: look.fontFamily,
    fontSize: look.fontSize,
    letterSpacing: look.letterSpacing,
    lineHeight: look.lineHeight,
    cursorStyle: look.cursorStyle,
    theme: { ...look.colors },
  };
}

export interface OpenPlayer {
  playback: Playback<unknown>;
  terminal: TerminalStage | null;
  desktop: DesktopStage | null;
  /** How long the recording is, in milliseconds. */
  duration: number;
}

export type PlayerProblem = "failed" | "unsupported";

const NOT_OPEN: PlaybackState = {
  position: 0,
  playing: false,
  seeking: true,
  ended: false,
  speed: 1,
  skipIdle: true,
  failed: false,
};

/** Opens a recording on an element, and closes it with the page. */
export function usePlayback(
  recording: Recording | null,
  room: HTMLElement | null,
  look: ConsoleLook,
  startAt: number,
) {
  const [player, setPlayer] = useState<OpenPlayer | null>(null);
  const [problem, setProblem] = useState<PlayerProblem | null>(null);
  const lookRef = useRef(look);
  lookRef.current = look;

  useEffect(() => {
    if (!recording || !room) return;
    let closed = false;
    let opened: OpenPlayer | null = null;

    const open = async () => {
      const index = await getRecordingIndex(recording);
      const source = recordingSource(recording.id, index.sizeBytes);
      const options = savedChoices();
      if (recording.format === "guacamole") {
        const { DesktopStage } = await import("./desktop-stage");
        if (closed) return;
        const desktop = new DesktopStage(room, () => setProblem("unsupported"));
        opened = {
          playback: new Playback(
            source,
            index,
            desktopParser(index.startMs),
            desktop,
            options,
          ) as Playback<unknown>,
          terminal: null,
          desktop,
          duration: index.durationMs,
        };
      } else {
        const { TerminalStage } = await import("./terminal-stage");
        if (closed) return;
        const isText = recording.format === "text";
        const terminal = new TerminalStage(room, {
          ...terminalLook(lookRef.current),
          scrollback: isText ? TEXT_LINES : SCROLLBACK,
        });
        opened = {
          playback: new Playback(
            source,
            index,
            isText ? parseText : parseTerminal,
            terminal,
            options,
          ) as Playback<unknown>,
          terminal,
          desktop: null,
          duration: index.durationMs,
        };
      }
      setPlayer(opened);
      await opened.playback.seek(startAt * 1000);
      if (recording.format !== "text") opened.playback.play();
    };

    setProblem(null);
    open().catch((error) => {
      if (closed) return;
      console.error("[recording] could not open", error);
      setProblem("failed");
    });
    return () => {
      closed = true;
      opened?.playback.close();
      setPlayer(null);
    };
  }, [recording, room, startAt]);

  useEffect(() => {
    player?.terminal?.setLook(terminalLook(look));
  }, [player, look]);

  const playback = player?.playback;
  const state = useSyncExternalStore(
    playback?.subscribe ?? noSubscribe,
    playback?.getState ?? notOpen,
  );
  return { player, state, problem: state.failed ? "failed" : problem };
}

const noSubscribe = () => () => {};
const notOpen = () => NOT_OPEN;
