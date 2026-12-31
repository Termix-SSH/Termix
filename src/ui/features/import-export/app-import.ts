import { apiErrorMessage } from "@/lib/error-message";
import {
  MAX_IMPORT_HOSTS,
  type AppFormat,
  type ConnectionType,
  type ImportWarning,
  type SkippedEntry,
} from "../../../types/app-import.js";

export interface PreviewHost {
  name: string;
  ip: string;
  port: number;
  username: string;
  folder: string[];
  connectionType: ConnectionType;
  hasPassword: boolean;
  hasKey?: boolean;
  /** A jump host the file only points at. */
  implied?: boolean;
  /** The host already in Termix that is used for it. */
  existing?: string;
  /** Jump hosts, first hop first. */
  via?: string[];
}

export interface Preview {
  format: AppFormat;
  hosts: PreviewHost[];
  skipped: SkippedEntry[];
  warnings?: ImportWarning[];
}

export interface AppImportResult {
  success: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: string[];
  notImported?: SkippedEntry[];
  warnings?: ImportWarning[];
}

/** Why the server would not read or import a file, in the user's words. */
export function importErrorMessage(
  t: (key: string, values?: Record<string, unknown>) => string,
  error: unknown,
  fallback: string,
): string {
  const code = (error as { response?: { data?: { code?: unknown } } })?.response
    ?.data?.code;
  if (code === "tooMany") {
    return t("appImport.tooMany", { max: MAX_IMPORT_HOSTS });
  }
  if (code === "unknownFormat") return t("appImport.unknownFormat");
  return apiErrorMessage(error, fallback);
}

/**
 * Text from file bytes. regedit writes UTF-16 with a byte order mark, the
 * others UTF-8, sometimes with one, or the Windows code page (MobaXterm).
 */
export function decodeFileBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  // UTF-16 without a mark still has a zero byte after most ASCII letters.
  const sample = bytes.subarray(0, 200);
  let zeros = 0;
  for (let i = 1; i < sample.length; i += 2) if (sample[i] === 0) zeros++;
  if (sample.length > 8 && zeros > sample.length / 4) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The server takes up to this much text in one import. */
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 200;

export class ImportTooLargeError extends Error {}

/** Collects chunks and stops once they pass the limit. */
function collector(limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  return {
    add(chunk: Uint8Array) {
      size += chunk.length;
      if (size > limit) throw new ImportTooLargeError();
      chunks.push(chunk);
    },
    bytes() {
      const out = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
      }
      return out;
    },
  };
}

async function gunzip(bytes: Uint8Array, limit: number): Promise<Uint8Array> {
  const out = collector(limit);
  const reader = new Response(bytes as BodyInit)
    .body!.pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out.bytes();
    out.add(value);
  }
}

interface EntryStream {
  on(event: "data", listener: (chunk: Uint8Array) => void): EntryStream;
  on(event: "error", listener: (error: Error) => void): EntryStream;
  on(event: "end", listener: () => void): EntryStream;
  pause(): EntryStream;
  resume(): EntryStream;
}

/** The documents inside a zipped Royal TS file. */
async function unzip(bytes: Uint8Array, limit: number): Promise<Uint8Array[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files).filter(
    (entry) => !entry.dir && /\.(rtsz|rtsx|xml)$/i.test(entry.name),
  );
  if (entries.length > MAX_ARCHIVE_ENTRIES) throw new ImportTooLargeError();
  const out: Uint8Array[] = [];
  let left = limit;
  for (const entry of entries) {
    const chunks = collector(left);
    const stream = (
      entry as unknown as {
        internalStream(type: "uint8array"): EntryStream;
      }
    ).internalStream("uint8array");
    await new Promise<void>((resolve, reject) => {
      stream
        .on("data", (chunk) => {
          try {
            chunks.add(chunk);
          } catch (error) {
            stream.pause();
            reject(error);
          }
        })
        .on("error", reject)
        .on("end", () => resolve())
        .resume();
    });
    const content = chunks.bytes();
    left -= content.length;
    out.push(content);
  }
  return out;
}

/** Royal TS may save a document compressed. */
async function unpack(
  name: string,
  bytes: Uint8Array,
  limit: number,
): Promise<Uint8Array[]> {
  if (/\.(rtsz|rtsx)$/i.test(name)) {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      return [await gunzip(bytes, limit)];
    }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return unzip(bytes, limit);
  }
  return [bytes];
}

/** Parts of a synced XPipe vault that hold no hosts and would fill the limit. */
const NOT_READ =
  /(^|\/)\.git\/|(^|\/)(stores|categories)\/[^/]+\/state\.json$|(^|\/)(\.xpipe|storage)\/icons\//;

export async function readImportFiles(
  files: Iterable<File>,
): Promise<Array<{ name: string; content: string }>> {
  const out: Array<{ name: string; content: string }> = [];
  let total = 0;
  for (const file of files) {
    const relative = (file as File & { webkitRelativePath?: string })
      .webkitRelativePath;
    const name = relative || file.name;
    if (NOT_READ.test(name)) continue;
    if (total + file.size > MAX_TOTAL_BYTES) throw new ImportTooLargeError();
    const bytes = new Uint8Array(await file.arrayBuffer());
    for (const part of await unpack(name, bytes, MAX_TOTAL_BYTES - total)) {
      total += part.length;
      if (total > MAX_TOTAL_BYTES) throw new ImportTooLargeError();
      out.push({ name, content: decodeFileBytes(part) });
    }
  }
  return out;
}

/** What an import did in one line, leaving out what did not happen. */
export function importSummary(
  t: (key: string, options: { count: number }) => string,
  result: Partial<
    Pick<AppImportResult, "success" | "updated" | "skipped" | "failed">
  >,
): string {
  const { success = 0, updated = 0, skipped = 0, failed = 0 } = result;
  const parts = [t("importResult.imported", { count: success })];
  if (updated) parts.push(t("importResult.updated", { count: updated }));
  if (skipped) parts.push(t("importResult.skipped", { count: skipped }));
  if (failed) parts.push(t("importResult.failed", { count: failed }));
  return parts.join(", ");
}
