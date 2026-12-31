import * as React from "react";
import { ApiError } from "@/api/client";
import {
  getRestoreState,
  sendRestorePart,
  startRestoreUpload,
  startServerRestore,
  type RestoreState,
} from "@/api/server-backup-api";
import { retryDelay, wait } from "@/lib/wait";

const PART_TRIES = 5;
const POLL_MS = 1500;
/** After this long without the server, say what to do. */
const SLOW_MS = 60_000;

export type Phase =
  "form" | "uploading" | "checking" | "restoring" | "restarting" | "done";

export interface RestoreInput {
  file: File;
  passphrase: string;
  encryptionKey?: string;
}

type Undone = { createdAt: string; version: string };

const codeOf = (error: unknown, fallback: string) =>
  error instanceof ApiError
    ? error.status === 429
      ? "tooMany"
      : (error.code ?? fallback)
    : fallback;

/** A refusal from the server is final. Anything else may be the connection. */
const worthAnotherTry = (error: unknown) =>
  !(error instanceof ApiError) ||
  !error.status ||
  error.status === 408 ||
  (error.status >= 500 && error.status !== 507);

/**
 * Sends the file in parts and goes on from what the server has, so a short
 * break in the connection does not start it over. Returns the upload's id.
 */
export async function uploadBackup(
  file: File,
  onPercent: (percent: number) => void,
  signal: AbortSignal,
): Promise<string> {
  const { id, partBytes } = await startRestoreUpload(file.size);
  let sent = 0;
  let tries = 0;
  while (sent < file.size) {
    const from = sent;
    try {
      const { received } = await sendRestorePart(
        id,
        from,
        file.slice(from, from + partBytes),
        {
          signal,
          onSent: (bytes) =>
            onPercent(
              Math.min(100, Math.floor(((from + bytes) / file.size) * 100)),
            ),
        },
      );
      sent = received;
      if (sent > from) {
        tries = 0;
        continue;
      }
    } catch (error) {
      if (signal.aborted || !worthAnotherTry(error)) throw error;
      if (tries >= PART_TRIES) throw error;
    }
    if (tries >= PART_TRIES) throw new Error("The upload does not go on");
    await wait(retryDelay(tries++, 1000, 10_000), signal);
    signal.throwIfAborted();
  }
  return id;
}

/** One restore from the first run screen, from the upload to the new start. */
export function useRestore() {
  const [phase, setPhase] = React.useState<Phase>("form");
  const [percent, setPercent] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [undone, setUndone] = React.useState<Undone | null>(null);
  const [slow, setSlow] = React.useState(false);
  // The file stays on the server after a wrong passphrase.
  const uploaded = React.useRef<{ file: File; id: string } | null>(null);
  const controller = React.useRef<AbortController | null>(null);

  const fail = React.useCallback((code: string) => {
    if (code === "damaged" || code === "uploadFailed") uploaded.current = null;
    setError(code);
    setPhase("form");
  }, []);

  const watch = React.useCallback(
    async (signal: AbortSignal) => {
      let restarted = false;
      let lastAnswer = Date.now();
      while (!signal.aborted) {
        let state: RestoreState | null = null;
        try {
          state = await getRestoreState();
        } catch {
          // Gone while it starts again.
        }
        if (signal.aborted) return;
        if (state) lastAnswer = Date.now();
        setSlow(Date.now() - lastAnswer > SLOW_MS);
        // It has accounts now.
        if (state && !state.available) return setPhase("done");
        if (state?.available) {
          const { step } = state;
          if (step === "failed") return fail(state.code ?? "failed");
          if (step === "idle") {
            if (restarted && !state.undone) return setPhase("done");
            setUndone(state.undone);
            return setPhase("form");
          }
          restarted ||= step === "restarting";
          setPhase(step);
          setPercent(state.percent);
        }
        await wait(POLL_MS, signal);
      }
    },
    [fail],
  );

  // One may already run, or the last one may have been undone.
  React.useEffect(() => {
    const own = new AbortController();
    controller.current = own;
    getRestoreState()
      .then((state) => {
        if (own.signal.aborted || !state.available) return;
        if (state.step === "idle" || state.step === "failed") {
          setUndone(state.undone);
          return;
        }
        setPhase(state.step);
        void watch(own.signal);
      })
      .catch(() => {});
    return () => controller.current?.abort();
  }, [watch]);

  const start = async ({ file, passphrase, encryptionKey }: RestoreInput) => {
    controller.current?.abort();
    const { signal } = (controller.current = new AbortController());
    setError(null);
    setUndone(null);
    setPercent(0);
    try {
      if (uploaded.current?.file !== file) {
        setPhase("uploading");
        const id = await uploadBackup(file, setPercent, signal);
        uploaded.current = { file, id };
      }
      setPhase("checking");
      await startServerRestore({
        id: uploaded.current!.id,
        passphrase,
        encryptionKey: encryptionKey || undefined,
      });
    } catch (failure) {
      if (!signal.aborted) fail(codeOf(failure, "uploadFailed"));
      return;
    }
    await watch(signal);
  };

  return { phase, percent, error, undone, slow, start };
}
