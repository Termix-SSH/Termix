import { AsyncResource } from "node:async_hooks";
import type { Readable } from "node:stream";
import type { Request, Response } from "express";
import multer from "multer";

export interface StreamedFile {
  /** Without folders. */
  name: string;
  /** Read it to the end or call resume(), or the request never finishes. */
  stream: Readable;
}

/**
 * Hands a multipart file to onFile as it arrives, with the fields sent before
 * it. Nothing is kept in memory or on disk. onEnd runs once when the body is
 * read or failed. The caller answers the request.
 */
export function receiveUpload(
  req: Request,
  res: Response,
  onFile: (file: StreamedFile, field: (name: string) => string) => void,
  onEnd: (error?: unknown) => void,
): void {
  // A repeated field arrives as a list and counts as missing.
  const field = (name: string) => {
    const value = (req.body as Record<string, unknown>)[name];
    return typeof value === "string" ? value : "";
  };
  // The body comes in outside the request's context, where nobody is acting.
  const receive = AsyncResource.bind(onFile);
  const parse = multer({
    // Browsers send the file name as raw UTF-8; the default is latin1.
    defParamCharset: "utf8",
    storage: {
      _handleFile(_req, file, done) {
        file.stream.once("close", () => done(null));
        receive({ name: file.originalname, stream: file.stream }, field);
      },
      _removeFile: (_req, _file, done) => done(null),
    },
  }).any();
  parse(req, res, onEnd);
}
