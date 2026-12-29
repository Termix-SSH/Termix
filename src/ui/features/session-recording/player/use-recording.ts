import { useEffect, useState } from "react";
import type { Recording } from "@/types/session-recording/api";
import { getRecording } from "../recordings-api";

/** The recording to play, read when a link named only its id. */
export function useRecording(id: number, known: Recording | undefined) {
  const [recording, setRecording] = useState<Recording | null>(known ?? null);
  const [missing, setMissing] = useState(false);
  const [hold, setHold] = useState(known?.hold ?? false);

  useEffect(() => {
    if (known) return;
    let active = true;
    getRecording(id)
      .then((found) => {
        if (!active) return;
        setRecording(found);
        setHold(found.hold);
      })
      .catch(() => active && setMissing(true));
    return () => {
      active = false;
    };
  }, [id, known]);

  return { recording, missing, hold, setHold };
}
