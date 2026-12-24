import { execChannel } from "./session.js";

const MAX_COLLECTED_BYTES = 64 * 1024 * 1024;

/** execChannel for output that is kept in memory: too much of it ends it. */
export const execCollected: typeof execChannel = (session, command, callback) =>
  execChannel(session, command, (error, stream) => {
    if (!error) {
      let bytes = 0;
      const count = (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_COLLECTED_BYTES) stream.destroy();
      };
      stream.on("data", count);
      stream.stderr?.on("data", count);
    }
    callback(error, stream);
  });
