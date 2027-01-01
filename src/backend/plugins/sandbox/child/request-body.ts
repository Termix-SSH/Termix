import { AsyncResource } from "node:async_hooks";
import type http from "node:http";
import type { Readable } from "node:stream";

/**
 * Feeds a body core streams to the plugin into the request rebuilt for its
 * router. The request is marked complete before it ends, as Node's HTTP
 * parser does: an IncomingMessage that ends incomplete is destroyed as
 * aborted, and a body parser still finishing, like multer, fails the upload.
 *
 * The bytes arrive on the channel to core, outside any request. Binding keeps
 * them part of this one, so a plugin that reads the body itself still has its
 * user afterwards.
 */
export function streamRequestBody(
  req: http.IncomingMessage,
  bodyPort: Readable,
): void {
  bodyPort.on(
    "data",
    AsyncResource.bind((chunk: Buffer) => {
      if (!req.push(chunk)) bodyPort.pause();
    }),
  );
  req._read = () => bodyPort.resume();
  bodyPort.on(
    "end",
    AsyncResource.bind(() => {
      req.complete = true;
      req.push(null);
      if (!bodyPort.destroyed) bodyPort.destroy();
    }),
  );
  bodyPort.on(
    "error",
    AsyncResource.bind((error: Error) => {
      req.destroy(error);
    }),
  );
}
