import { useEffect, useState } from "react";
import type { RecordingMatch } from "@/types/session-recording/api";
import { searchRecording } from "../recordings-api";

const NONE = { matches: [] as RecordingMatch[], more: false };

/** Asks the server for a text, once the person stops typing. */
export function useRecordingSearch(id: number, text: string) {
  const [found, setFound] = useState({ ...NONE, text: "", failed: false });
  const query = text.trim();

  useEffect(() => {
    if (!query) {
      setFound({ ...NONE, text: "", failed: false });
      return;
    }
    const stop = new AbortController();
    const timer = setTimeout(() => {
      searchRecording(id, query, stop.signal)
        .then((result) => setFound({ ...result, text: query, failed: false }))
        .catch(() => {
          if (!stop.signal.aborted) {
            setFound({ ...NONE, text: query, failed: true });
          }
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [id, query]);

  return { ...found, searching: query !== found.text };
}
