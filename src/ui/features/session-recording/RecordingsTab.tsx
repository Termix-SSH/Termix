import { lazy, Suspense, useEffect, useState } from "react";
import type { TabProps } from "@/app-api";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import type { Recording } from "@/types/session-recording/api";
import { readTime } from "./format";
import { RecordingsList, type RecordedHost } from "./RecordingsList";

// Only loaded once somebody opens a recording.
const Player = lazy(() =>
  import("./player/RecordingPlayer").then((m) => ({
    default: m.RecordingPlayer,
  })),
);

interface Opened {
  id: number;
  /** In seconds. */
  at: number;
  recording?: Recording;
}

function linkedRecording(data: TabProps["tab"]["data"]): Opened | null {
  const params = (
    data?.viewLink as { params?: Record<string, string> } | undefined
  )?.params;
  const id = Number(params?.recording);
  return Number.isSafeInteger(id) && id > 0
    ? { id, at: readTime(params?.t ?? "") ?? 0 }
    : null;
}

const hostOf = (data: TabProps["tab"]["data"]) =>
  (data?.host as RecordedHost | undefined) ?? null;

/** The Recordings page: the list, and the player on top of it. */
export function RecordingsTab({ tab, isVisible }: TabProps) {
  const { data } = tab;
  const [opened, setOpened] = useState(() => linkedRecording(data));
  const [host, setHost] = useState(() => hostOf(data));

  // A host's menu or a link opens the same tab again with new data.
  useEffect(() => {
    if (!data) return;
    const linked = linkedRecording(data);
    if (linked) setOpened(linked);
    const asked = hostOf(data);
    if (asked) {
      setHost(asked);
      setOpened(null);
    }
  }, [data]);

  return (
    <Pane className="flex h-full flex-col">
      <div className={opened ? "hidden" : "flex min-h-0 flex-1"}>
        <RecordingsList
          visible={isVisible && !opened}
          host={host}
          onHostChange={setHost}
          onOpen={(recording) =>
            setOpened({ id: recording.id, at: 0, recording })
          }
        />
      </div>
      {opened && (
        <Suspense fallback={<LoadingState />}>
          <Player
            key={`${opened.id}:${opened.at}`}
            id={opened.id}
            known={opened.recording}
            startAt={opened.at}
            onBack={() => setOpened(null)}
          />
        </Suspense>
      )}
    </Pane>
  );
}
