import { jobsStore } from "@/jobs";
import { saveFile } from "@/lib/save-file";
import type { Recording } from "@/types/session-recording/api";
import { recordingTitle } from "../format";
import {
  downloadRecording,
  getRecordingIndex,
  recordingSource,
  type FileFormat,
} from "../recordings-api";

export type ExportFormat = FileFormat | "video";

const RAW_TYPES: Record<string, string> = {
  asciicast: "cast",
  guacamole: "guac",
};

/** The formats a recording can be saved as, the most useful first. */
export function formatsFor(recording: Recording): ExportFormat[] {
  if (recording.format === "guacamole") return ["video", "raw"];
  if (recording.format === "text") return ["text"];
  return ["text", "timedText", "raw"];
}

function fileName(recording: Recording, format: ExportFormat): string {
  const name = recordingTitle(recording)
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  const type =
    format === "video"
      ? "webm"
      : format === "raw"
        ? (RAW_TYPES[recording.format ?? ""] ?? "txt")
        : "txt";
  return `${name || `session-${recording.id}`}.${type}`;
}

async function make(
  recording: Recording,
  format: ExportFormat,
  onPercent: (percent: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  if (format !== "video") {
    const size = recording.sizeBytes || Infinity;
    return downloadRecording(recording.id, format, {
      signal,
      // Text is smaller than the recording, so it ends before 100.
      onBytes: (done) => onPercent((done / size) * 100),
    });
  }
  const [index, { makeVideo }] = await Promise.all([
    getRecordingIndex(recording),
    import("./video"),
  ]);
  return makeVideo(recordingSource(recording.id, index.sizeBytes), index, {
    onProgress: onPercent,
    signal,
  });
}

/**
 * Saves recordings as files, one after another, as one job in the bottom
 * bar. A failed one does not stop the rest.
 */
export async function exportRecordings(
  recordings: Recording[],
  format: ExportFormat,
): Promise<void> {
  const stop = new AbortController();
  const single = recordings.length === 1;
  const job = jobsStore().startLocal({
    kind: "recording-export",
    title: single
      ? {
          key: "features.session-recording.export.job",
          params: { name: recordingTitle(recordings[0]) },
        }
      : {
          key: "features.session-recording.export.jobMany",
          params: { count: recordings.length },
        },
    stop: () => stop.abort(),
  });
  let failed = 0;
  for (const [index, recording] of recordings.entries()) {
    if (stop.signal.aborted) break;
    try {
      const file = await make(
        recording,
        format,
        (percent) =>
          job.update({
            percent:
              ((index + Math.min(percent, 99) / 100) / recordings.length) * 100,
          }),
        stop.signal,
      );
      if (!stop.signal.aborted) saveFile(fileName(recording, format), file);
    } catch (error) {
      if (stop.signal.aborted) break;
      console.error("[recording] export failed", error);
      failed++;
    }
  }
  if (stop.signal.aborted) job.stopped();
  else if (failed === 0) job.done();
  else {
    job.fail(
      single
        ? { key: "features.session-recording.export.failed" }
        : {
            key: "features.session-recording.export.failedSome",
            params: { count: failed },
          },
    );
  }
}
