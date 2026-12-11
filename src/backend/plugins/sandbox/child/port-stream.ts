import { Duplex } from "node:stream";
import type { StreamPort } from "../rpc.js";
import { quietTransportStream } from "../transport-bridge.js";

/** What a port stream needs of the RPC endpoint. */
export interface PortStreamEndpoint {
  notify: (method: string, args: unknown[]) => void;
}

/**
 * A byte stream over a port core holds the other end of. Destroying it tells
 * core to close its end too.
 */
export function portStream(
  port: StreamPort,
  endpoint: PortStreamEndpoint,
  options: { allowHalfOpen?: boolean } = {},
): Duplex {
  const stream = new Duplex({
    allowHalfOpen: options.allowHalfOpen,
    read() {
      port.resume();
    },
    write(chunk: Buffer, _encoding, callback) {
      if (port.write(Buffer.from(chunk))) callback();
      else port.once("drain", () => callback());
    },
    final(callback) {
      port.end();
      callback();
    },
    destroy(error, callback) {
      if (!port.destroyed) {
        endpoint.notify("stream.close", [port.sid]);
        port.destroy();
      }
      callback(error);
    },
  });
  port.on("data", (chunk: Buffer) => {
    if (!stream.push(chunk)) port.pause();
  });
  port.on("end", () => stream.push(null));
  port.on("error", (error: Error) => stream.destroy(error));
  // Lets ssh.connect hand the same channel back to core as a sock.
  Object.defineProperty(stream, "termixStreamId", { value: port.sid });
  // ssh2 calls this on its sock; core holds the real socket.
  Object.defineProperty(stream, "setNoDelay", {
    value: (on = true) => {
      endpoint.notify("stream.noDelay", [port.sid, on]);
      return stream;
    },
  });
  return stream;
}

/**
 * The sock ssh2 gets from ssh.openTransport. A route that drops (a relay
 * whose connection was reset) reaches the plugin only as an end, and ssh2
 * reports a lost connection only when its sock closes, so this sock closes
 * when it ends, as a TCP socket would.
 */
export function transportSock(
  port: StreamPort,
  endpoint: PortStreamEndpoint,
): Duplex {
  return quietTransportStream(
    portStream(port, endpoint, { allowHalfOpen: false }),
  );
}
