type RecordingFormat = "asciicast" | "guacamole" | "text";

/** One recording as the server lists it. */
export interface Recording {
  id: number;
  hostId: number | null;
  userId: string | null;
  username: string | null;
  target: string | null;
  startedAt: string;
  endedAt: string | null;
  /** In seconds. */
  duration: number | null;
  protocol: string;
  format: RecordingFormat | null;
  cutShort: string | null;
  sha256: string | null;
  hold: boolean;
  encrypted: boolean;
  sizeBytes: number | null;
  includeOutputTimestamps?: boolean;
}

export const RECORDING_SORTS = [
  "target",
  "protocol",
  "username",
  "startedAt",
  "duration",
  "sizeBytes",
] as const;
export type RecordingSort = (typeof RECORDING_SORTS)[number];

/** A place in the file a player can start from without what came before. */
export interface SeekPoint {
  /** Milliseconds since the recording started. */
  at: number;
  offset: number;
  /** Byte ranges to play first, for what the file only says once. */
  before?: Array<[start: number, end: number]>;
}

export interface RecordingIndex {
  /** The clock of a desktop recording at its first frame. */
  startMs: number;
  durationMs: number;
  sizeBytes: number;
  points: SeekPoint[];
}

export interface RecordingMatch {
  /** Seconds since the start, when the line was finished. */
  at: number;
  line: string;
}

export const MAX_NOTE_LENGTH = 500;

/** What someone wrote at a point of a recording. */
export interface RecordingNote {
  id: number;
  /** Milliseconds since the recording started. */
  at: number;
  username: string | null;
  text: string;
  /** The caller wrote it. */
  mine: boolean;
}
