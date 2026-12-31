/** The plugin's sockets and raw upgrades, over streams from core. */
import http from "node:http";
import { PassThrough } from "node:stream";
import { type StreamPort } from "../rpc.js";
import { createChildSocket } from "./socket.js";
import { type AnyFn, als, endpoint } from "./process.js";

export const wsRoutes = new Map<string, AnyFn>();

export const upgradeRoutes = new Map<string, AnyFn>();

endpoint.handle("ws.open", ([routePath, metaArg, portArg]) => {
  const handler = wsRoutes.get(String(routePath));
  if (!handler) throw new Error(`No socket route ${routePath}`);
  const meta = metaArg as {
    userId: string;
    clientIp: string;
    requestOrigin: string;
    apiKeyId?: string;
    request: unknown;
    unlocked: boolean;
  };
  const port = portArg as StreamPort;
  const store = als.getStore();
  const socket = createChildSocket(port, (fn) => als.run(store ?? {}, fn));
  // ctx.ssh.prepare's host key prompt names the socket by this.
  Object.defineProperty(socket, "termixSocketId", { value: port.sid });
  return handler({
    userId: meta.userId,
    socket,
    request: meta.request,
    clientIp: meta.clientIp,
    requestOrigin: meta.requestOrigin,
    ...(meta.apiKeyId ? { apiKeyId: meta.apiKeyId } : {}),
    isDataUnlocked: () => meta.unlocked,
  });
});

endpoint.handle(
  "ws.upgrade",
  ([routePath, requestArg, portArg, headArg, userId]) => {
    const handler = upgradeRoutes.get(String(routePath));
    if (!handler) throw new Error(`No upgrade route ${routePath}`);
    const meta = requestArg as {
      method: string;
      url: string;
      headers: Record<string, string>;
      httpVersion: string;
      apiKeyId?: string;
    };
    const socket = portArg as StreamPort & Record<string, unknown>;
    // What libraries expect of a net.Socket and the port can't do.
    for (const name of [
      "setTimeout",
      "setNoDelay",
      "setKeepAlive",
      "ref",
      "unref",
    ]) {
      socket[name] ??= () => socket;
    }
    const request = new http.IncomingMessage(
      new PassThrough() as never,
    ) as http.IncomingMessage;
    request.method = meta.method;
    request.url = meta.url;
    if (meta.apiKeyId)
      (request as http.IncomingMessage & { apiKeyId?: string }).apiKeyId =
        meta.apiKeyId;
    request.headers = meta.headers;
    request.httpVersion = meta.httpVersion;
    request.push(null);
    handler(
      request,
      socket,
      Buffer.from(headArg as Uint8Array),
      String(userId ?? ""),
    );
    return true;
  },
);
