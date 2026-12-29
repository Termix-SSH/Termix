import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnectionOrigin } from "@/api/connection-origin";
import {
  CheckError,
  findCheckPlace,
  readCheck,
  startCheck,
  stopCheck,
  type CheckPlace,
} from "@/api/host-check-api";
import { wait } from "@/lib/wait";
import type { Host } from "@/types/ui-types";
import type { CheckPart, CheckRun } from "../../../types/host-check";

const ASK_MS = 500;

export type CheckRuns = Partial<Record<CheckPart, CheckRun>>;

/** Runs the parts of a check and stops the one that runs when it unmounts. */
export function useCheckRuns(host: Host) {
  const [runs, setRuns] = useState<CheckRuns>({});
  const [running, setRunning] = useState<CheckPart | null>(null);
  const [error, setError] = useState<CheckError | null>(null);
  const [origin, setOrigin] = useState<ConnectionOrigin | null>(null);
  const abort = useRef<AbortController | null>(null);
  // The host list is read again now and then; the check keeps the one it got.
  const target = useRef(host);

  const start = useCallback(async (part: CheckPart) => {
    abort.current?.abort();
    const mine = new AbortController();
    abort.current = mine;
    const { signal } = mine;
    setError(null);
    setRunning(part);
    // The check itself starts over, the other parts add to it.
    setRuns((before) =>
      part === "base" ? {} : { ...before, [part]: undefined },
    );
    let place: CheckPlace | null = null;
    let run: CheckRun | null = null;
    try {
      place = await findCheckPlace(target.current);
      if (signal.aborted) return;
      setOrigin(place.origin);
      run = await startCheck(place, part);
      while (!signal.aborted) {
        const now = run;
        setRuns((before) => ({ ...before, [part]: now }));
        if (run.state !== "running") return;
        await wait(ASK_MS, signal);
        if (!signal.aborted) run = await readCheck(place, run.id);
      }
    } catch (caught) {
      if (signal.aborted) return;
      setError(
        caught instanceof CheckError ? caught : new CheckError("failed"),
      );
    } finally {
      if (signal.aborted && place && run?.state === "running") {
        void stopCheck(place, run.id).catch(() => {});
      }
      if (abort.current === mine) {
        const last = run;
        if (signal.aborted && last) {
          setRuns((before) => ({
            ...before,
            [part]: { ...last, state: "stopped" },
          }));
        }
        setRunning(null);
      }
    }
  }, []);

  const stop = useCallback(() => abort.current?.abort(), []);

  useEffect(() => {
    void start("base");
    return stop;
  }, [start, stop]);

  return { runs, running, error, origin, start, stop };
}
