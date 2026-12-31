/**
 * The way through the proxy for a WebSocket client. Requests take undici's
 * dispatchers, which the ws package can't use.
 */

import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { resolveProxyUrl } from "./proxy-agent.js";
import { connectThroughProxy } from "./proxy-helper.js";

/** Undefined when nothing is in between. */
export async function webSocketAgent(
  url: string,
): Promise<http.Agent | undefined> {
  const target = url.replace(/^ws/i, "http");
  const proxy = await resolveProxyUrl(target);
  if (!proxy) return undefined;
  const { protocol, hostname, port } = new URL(target);
  const secure = protocol === "https:";
  const host = hostname.replace(/^\[|\]$/g, "");

  const agent = secure ? new https.Agent() : new http.Agent();
  agent.createConnection = (options, callback) => {
    connectThroughProxy(proxy, host, Number(port) || (secure ? 443 : 80)).then(
      (socket) => {
        if (!secure) {
          socket.resume();
          callback?.(null, socket);
          return;
        }
        const wrapped = tls.connect({
          ...(options as tls.ConnectionOptions),
          socket,
        });
        const failed = (error: Error) => {
          socket.destroy();
          callback?.(error, wrapped);
        };
        wrapped.once("error", failed);
        wrapped.once("secureConnect", () => {
          wrapped.off("error", failed);
          callback?.(null, wrapped);
        });
      },
      (error: Error) => callback?.(error, undefined as never),
    );
    return undefined;
  };
  return agent;
}
