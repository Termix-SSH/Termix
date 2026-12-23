import fs from "node:fs/promises";
import path from "node:path";
import { REQUIRED_MESSAGE } from "../session-recording/policy.js";
import { runningRecorder } from "../session-recording/recorder.js";
import { freeBytes, MIN_FREE_BYTES } from "../session-recording/writer.js";
import type { CutShort } from "../session-recording/writer.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { GuacamoleRecordingMetadata } from "./token-service.js";

const CHECK_MS = 10_000;
const NOTE = ".json";

/** Where Termix reads what an external guacd records. */
export function guacdRecordingsDir(
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return path.resolve(
    env.GUACD_RECORDING_BACKEND_PATH ||
      path.join(dataDir, "session_recordings", "guacamole"),
  );
}

export type GuacdRecordings = ReturnType<typeof createGuacdRecordings>;

/**
 * Sessions on an external guacd. guacd writes the file itself, so Termix
 * takes it over when the session ends. A note next to the file says whose it
 * is, so one that was running when Termix stopped is not lost.
 */
export function createGuacdRecordings(deps: {
  log: FeatureLogger;
  dir: string;
  checkMs?: number;
  waitMs?: number;
}) {
  const { log, dir, checkMs = CHECK_MS, waitMs = 1000 } = deps;
  const checks = new Map<string, NodeJS.Timeout>();

  function locate(recording: GuacamoleRecordingMetadata): string | null {
    const file = path.resolve(dir, recording.path);
    return path.dirname(file) === dir ? file : null;
  }

  const exists = (file: string) =>
    fs.stat(file).then(
      () => true,
      () => false,
    );

  async function canGoOn(file: string): Promise<boolean> {
    return (await exists(file)) && (await freeBytes(dir)) >= MIN_FREE_BYTES;
  }

  function stopChecking(recording: GuacamoleRecordingMetadata): void {
    clearInterval(checks.get(recording.path));
    checks.delete(recording.path);
  }

  async function take(
    recording: GuacamoleRecordingMetadata,
    file: string,
    cutShort: CutShort | null,
  ): Promise<void> {
    const recorder = runningRecorder();
    if (!recorder) throw new Error("Session recording is not running");
    const { hostId, target, userId, protocol, startedAt } = recording;
    const endedAt = cutShort ? (await fs.stat(file)).mtime : new Date();
    await recorder.importFile(
      {
        hostId,
        target,
        userId,
        protocol,
        startedAt,
        endedAt: endedAt.toISOString(),
      },
      file,
      { cutShort },
    );
    await fs.rm(`${file}${NOTE}`, { force: true });
  }

  return {
    /** end is called when recording is required and guacd isn't writing. */
    async begin(
      recording: GuacamoleRecordingMetadata,
      end: (message: string) => void,
    ): Promise<void> {
      const file = locate(recording);
      if (!file) return;
      if (recording.required) {
        const timer = setInterval(async () => {
          if (await canGoOn(file)) return;
          if (!checks.has(recording.path)) return;
          stopChecking(recording);
          end(REQUIRED_MESSAGE);
        }, checkMs);
        timer.unref();
        checks.set(recording.path, timer);
      }
      try {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(`${file}${NOTE}`, JSON.stringify(recording), {
          mode: 0o600,
        });
      } catch (error) {
        log.warn("Could not write to the guacd recordings folder", {
          operation: "guac_recording_note_error",
          path: dir,
          error: getErrorMessage(error),
        });
      }
    },

    /** guacd may still be writing when the socket closes, so this waits a bit. */
    async finish(recording: GuacamoleRecordingMetadata): Promise<void> {
      stopChecking(recording);
      const file = locate(recording);
      if (!file) return;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (!(await exists(file))) {
        await fs.rm(`${file}${NOTE}`, { force: true });
        log.warn("Guacamole recording file was not found", {
          operation: "guac_recording_missing",
          hostId: recording.hostId,
          path: file,
          guacdPath: recording.guacdPath ?? dir,
          hint:
            "guacd writes the recording to guacdPath, the backend reads it from path. " +
            "When guacd runs in its own container these must be the same volume: set " +
            "GUACD_RECORDING_PATH to guacd's mount point and GUACD_RECORDING_BACKEND_PATH to this one.",
        });
        return;
      }
      await take(recording, file, null);
    },

    /** Takes over what was still being recorded when Termix stopped. */
    async recover(): Promise<void> {
      const notes = (await fs.readdir(dir).catch(() => [] as string[])).filter(
        (name) => name.endsWith(NOTE),
      );
      for (const name of notes) {
        const note = path.join(dir, name);
        try {
          const recording = JSON.parse(
            await fs.readFile(note, "utf8"),
          ) as GuacamoleRecordingMetadata;
          const file = locate(recording);
          if (!file || `${file}${NOTE}` !== note) continue;
          if (await exists(file)) await take(recording, file, "stopped");
          else await fs.rm(note, { force: true });
        } catch (error) {
          log.warn("Could not take over a guacd recording", {
            operation: "guac_recording_recover_error",
            path: note,
            error: getErrorMessage(error),
          });
        }
      }
    },

    close(): void {
      for (const timer of checks.values()) clearInterval(timer);
      checks.clear();
    },
  };
}
