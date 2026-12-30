import Guacamole from "guacamole-common-js";
import { readText } from "./guacamole-text.ts";
import { saveFile } from "@/lib/save-file";

// The bundled Guacamole runtime exposes Client.createFileStream(), but the
// package's older TypeScript declaration omits it.
export interface GuacamoleFileStreamClient {
  createFileStream(mimetype: string, filename: string): Guacamole.OutputStream;
}

// The root stream of a Guacamole.Object maps stream name to mimetype; a stream
// carrying that same mimetype is itself a directory.
const STREAM_INDEX_MIMETYPE =
  "application/vnd.glyptodon.guacamole.stream-index+json";

export interface RemoteFileEntry {
  name: string;
  path: string;
  mimetype: string;
  isDirectory: boolean;
}

function isDirectoryMimetype(mimetype: string): boolean {
  return mimetype === STREAM_INDEX_MIMETYPE;
}

function joinPath(parent: string, name: string): string {
  return parent === "/" ? `/${name}` : `${parent}/${name}`;
}

export function parentPath(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut <= 0 ? "/" : path.slice(0, cut);
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1) || path;
}

// The server returns absolute paths as keys, but a malformed or relative key would
// otherwise produce a broken path on the next descent.
function parseDirectoryIndex(json: string, path: string): RemoteFileEntry[] {
  const index = JSON.parse(json) as Record<string, string>;

  return Object.entries(index)
    .map(([key, mimetype]) => {
      const name = basename(key);
      return {
        name,
        path: key.startsWith("/") ? key : joinPath(path, name),
        mimetype,
        isDirectory: isDirectoryMimetype(mimetype),
      };
    })
    .sort((a, b) =>
      a.isDirectory === b.isDirectory
        ? a.name.localeCompare(b.name)
        : a.isDirectory
          ? -1
          : 1,
    );
}

// A refused stream is answered with an error ack that never reaches the body
// callback, so every request needs its own deadline to avoid hanging forever.
const REQUEST_TIMEOUT_MS = 15000;

function requestStream(
  filesystem: Guacamole.Object,
  path: string,
): Promise<{ stream: Guacamole.InputStream; mimetype: string }> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Timed out reading ${path}`)),
      REQUEST_TIMEOUT_MS,
    );

    filesystem.requestInputStream(path, (stream, mimetype) => {
      clearTimeout(timeout);
      resolve({ stream, mimetype });
    });
  });
}

export async function listDirectory(
  filesystem: Guacamole.Object,
  path: string,
): Promise<RemoteFileEntry[]> {
  const { stream, mimetype } = await requestStream(filesystem, path);

  if (!isDirectoryMimetype(mimetype)) {
    throw new Error(`${path} is not a directory`);
  }

  const json = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Timed out reading ${path}`)),
      REQUEST_TIMEOUT_MS,
    );
    readText(
      stream,
      (text) => {
        clearTimeout(timeout);
        resolve(text);
      },
      () => stream.sendAck("OK", Guacamole.Status.Code.SUCCESS),
    );
    // The server sends nothing until the stream is acknowledged.
    stream.sendAck("OK", Guacamole.Status.Code.SUCCESS);
  });

  return parseDirectoryIndex(json, path);
}

export async function downloadFile(
  filesystem: Guacamole.Object,
  path: string,
): Promise<{ blob: Blob; filename: string }> {
  const { stream, mimetype } = await requestStream(filesystem, path);

  if (isDirectoryMimetype(mimetype)) {
    throw new Error(`${path} is a directory`);
  }

  const blob = await new Promise<Blob>((resolve) => {
    const reader = new Guacamole.BlobReader(stream, mimetype);
    reader.onend = () => resolve(reader.getBlob());
    stream.sendAck("OK", Guacamole.Status.Code.SUCCESS);
  });

  return { blob, filename: basename(path) };
}

export function uploadFile(
  filesystem: Guacamole.Object,
  directory: string,
  file: File,
  onProgress?: (sent: number, total: number) => void,
): Promise<void> {
  return writeUpload(
    filesystem.createOutputStream(
      file.type || "application/octet-stream",
      joinPath(directory, file.name),
    ),
    file,
    onProgress,
  );
}

/**
 * Uploads through Guacamole's connection-level file stream. RDP exposes this
 * path even when the server does not advertise a browsable filesystem object, so
 * display drops must not depend on `Client.onfilesystem` having fired.
 */
export function uploadFileToClient(
  client: GuacamoleFileStreamClient,
  file: File,
  onProgress?: (sent: number, total: number) => void,
): Promise<void> {
  return writeUpload(createClientFileStream(client, file), file, onProgress);
}

function createClientFileStream(
  client: GuacamoleFileStreamClient,
  file: File,
): Guacamole.OutputStream {
  return client.createFileStream(
    file.type || "application/octet-stream",
    file.name,
  );
}

/**
 * Each block waits for the server's answer, so the library's 6 KB ones make a
 * big upload over a slow line crawl.
 */
const UPLOAD_BLOCK = 64 * 1024;

/** The writer takes its block size when it is made. */
function blockWriter(stream: Guacamole.OutputStream): Guacamole.BlobWriter {
  const sizes = Guacamole.ArrayBufferWriter;
  const usual = sizes.DEFAULT_BLOB_LENGTH;
  sizes.DEFAULT_BLOB_LENGTH = UPLOAD_BLOCK;
  const writer = new Guacamole.BlobWriter(stream);
  sizes.DEFAULT_BLOB_LENGTH = usual;
  return writer;
}

function writeUpload(
  stream: Guacamole.OutputStream,
  file: File,
  onProgress?: (sent: number, total: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const refused = (status: Guacamole.Status) =>
      reject(
        new Error(
          status.message || `Server refused the upload of ${file.name}`,
        ),
      );
    // The first answer is to the open. The writer would take it for a block's
    // answer, and could end the file before all of it was sent.
    stream.onack = (opened) => {
      if (opened.isError()) return refused(opened);
      const writer = blockWriter(stream);
      // A rejected blob stops the writer without firing onerror or oncomplete;
      // only the error ack reports it, so without this the upload hangs forever.
      writer.onack = (status: Guacamole.Status) => {
        if (status.isError()) refused(status);
      };
      writer.onerror = () => reject(new Error(`Failed to upload ${file.name}`));
      writer.onprogress = (_blob: Blob, offset: number) =>
        onProgress?.(offset, file.size);
      writer.oncomplete = () => {
        writer.sendEnd();
        onProgress?.(file.size, file.size);
        resolve();
      };
      writer.sendBlob(file);
    };
  });
}

/**
 * Turns an upload failure into something a user can act on. The server answers a
 * refused stream with an ack like "FAIL (CANNOT OPEN)" - accurate, but it
 * means "the drive folder isn't writable", which is what people need to hear.
 */
export function describeUploadError(
  error: unknown,
  t: (key: "driveNotWritable" | "driveUnavailable" | "uploadFailed") => string,
): string {
  const message = error instanceof Error ? error.message : "";
  if (/cannot open|can't open|permission denied/i.test(message)) {
    return t("driveNotWritable");
  }
  if (/no fs/i.test(message)) {
    return t("driveUnavailable");
  }
  return message || t("uploadFailed");
}

/** Saves a file the remote side sends, as a download in this browser. */
export function saveIncomingFile(
  stream: Guacamole.InputStream,
  mimetype: string,
  filename: string,
): void {
  const reader = new Guacamole.BlobReader(stream, mimetype);
  reader.onend = () => saveFile(filename, reader.getBlob());
  stream.sendAck("OK", Guacamole.Status.Code.SUCCESS);
}
