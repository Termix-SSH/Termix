import { createPluginApi, pluginFetch } from "@/api/plugin-transport";
import type {
  Recording,
  RecordingIndex,
  RecordingMatch,
  RecordingNote,
  RecordingSort,
} from "@/types/session-recording/api";
import { chunkedSource, type ByteSource } from "./player/byte-source";

const FEATURE = "session-recording";
const api = () => createPluginApi(FEATURE);

export interface RecordingQuery {
  /** Everyone's, for people who may audit. */
  everyone: boolean;
  hostId?: number;
  protocol?: string;
  from?: string;
  search?: string;
  sort: RecordingSort;
  ascending: boolean;
  limit: number;
  offset: number;
}

export async function listRecordings(
  query: RecordingQuery,
): Promise<{ logs: Recording[]; total: number }> {
  const { everyone, ascending, ...rest } = query;
  const { data } = await api().get("/", {
    params: {
      ...rest,
      scope: everyone ? "all" : "own",
      order: ascending ? "asc" : "desc",
    },
  });
  return data;
}

export async function getRecording(id: number): Promise<Recording> {
  return (await api().get(`/${id}`)).data.log;
}

export async function getRecordingIndex({
  id,
  duration,
}: Recording): Promise<RecordingIndex> {
  const index: RecordingIndex = (await api().get(`/${id}/index`)).data;
  // The session may have gone on after the last thing it showed.
  const durationMs = Math.max(index.durationMs, (duration ?? 0) * 1000);
  return { ...index, durationMs };
}

export async function searchRecording(
  id: number,
  q: string,
  signal: AbortSignal,
): Promise<{ matches: RecordingMatch[]; more: boolean }> {
  return (await api().get(`/${id}/search`, { params: { q }, signal })).data;
}

export const deleteRecording = (id: number) => api().delete(`/${id}`);

export const holdRecording = (id: number, hold: boolean) =>
  api().put(`/${id}/hold`, { hold });

export async function verifyRecording(
  id: number,
): Promise<"ok" | "changed" | "unknown" | "missing"> {
  return (await api().post(`/${id}/verify`)).data.status;
}

export interface RecordingAccess {
  id: number;
  username: string | null;
  action: string;
  at: string;
}

export async function listAccess(id: number): Promise<RecordingAccess[]> {
  return (await api().get(`/${id}/access`)).data.access;
}

export async function listNotes(id: number): Promise<RecordingNote[]> {
  return (await api().get(`/${id}/notes`)).data.notes;
}

export const addNote = (id: number, at: number, text: string) =>
  api().post(`/${id}/notes`, { at, text });

export const changeNote = (id: number, noteId: number, text: string) =>
  api().put(`/${id}/notes/${noteId}`, { text }); // plugin-id-ok: a recording's notes, not the Notes plugin

export const deleteNote = (id: number, noteId: number) =>
  api().delete(`/${id}/notes/${noteId}`); // plugin-id-ok: a recording's notes, not the Notes plugin

/** The recording's bytes, read in parts as they are needed. */
export function recordingSource(id: number, size: number): ByteSource {
  return chunkedSource(size, async (start, end) => {
    const response = await pluginFetch(FEATURE, `/${id}/content`, {
      headers: { Range: `bytes=${start}-${end - 1}` },
    });
    if (response.status !== 206) {
      throw new Error(`Reading the recording failed (${response.status})`);
    }
    return new Uint8Array(await response.arrayBuffer());
  });
}

export type FileFormat = "text" | "timedText" | "raw";

const FILE_QUERY: Record<FileFormat, string> = {
  text: "&format=text",
  timedText: "&format=text&timestamps=true",
  raw: "",
};
const PART_BYTES = 8 * 1024 * 1024;

export async function downloadRecording(
  id: number,
  format: FileFormat,
  options: { onBytes: (done: number) => void; signal: AbortSignal },
): Promise<Blob> {
  const response = await pluginFetch(
    FEATURE,
    `/${id}/content?purpose=download${FILE_QUERY[format]}`,
    { signal: options.signal },
  );
  if (!response.ok || !response.body) {
    throw new Error(`The download failed (${response.status})`);
  }
  const parts: Blob[] = [];
  let waiting: Uint8Array<ArrayBuffer>[] = [];
  let waitingBytes = 0;
  let done = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { value, done: ended } = await reader.read();
    if (value) {
      waiting.push(value);
      waitingBytes += value.length;
      done += value.length;
      options.onBytes(done);
    }
    // The browser can keep a Blob on disk.
    if (waitingBytes >= PART_BYTES || ended) {
      parts.push(new Blob(waiting));
      waiting = [];
      waitingBytes = 0;
    }
    if (ended) break;
  }
  return new Blob(parts, {
    type: response.headers.get("Content-Type") ?? undefined,
  });
}
