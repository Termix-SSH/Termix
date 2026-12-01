/**
 * An undici dispatcher that reaches servers through a SOCKS proxy, for the
 * desktop app behind a system or ALL_PROXY SOCKS proxy (undici's ProxyAgent
 * only speaks HTTP proxies).
 */

import { isIP } from "node:net";
import tls from "node:tls";
import { Agent } from "undici";
import type { Dispatcher } from "undici-types";
import { SocksClient } from "socks";

const CONNECT_TIMEOUT_MS = 15_000;

export function isSocksProxyUrl(proxyUrl: string): boolean {
  return /^socks(4a?|5h?)?:\/\//i.test(proxyUrl);
}

export interface SocksTlsOptions {
  rejectUnauthorized?: boolean;
  pfx?: Buffer;
  passphrase?: string;
}

export function createSocksAgent(
  proxyUrl: string,
  tlsOptions: SocksTlsOptions = {},
): Dispatcher {
  const proxy = new URL(proxyUrl);
  const scheme = proxy.protocol.toLowerCase();
  const type = scheme === "socks4:" || scheme === "socks4a:" ? 4 : 5;
  const proxyHost = proxy.hostname.replace(/^\[|\]$/g, "");
  const proxyPort = Number(proxy.port) || 1080;
  const userId = proxy.username
    ? decodeURIComponent(proxy.username)
    : undefined;
  const password = proxy.password
    ? decodeURIComponent(proxy.password)
    : undefined;

  return new Agent({
    connect: (options, callback) => {
      const https = options.protocol === "https:";
      const port = Number(options.port) || (https ? 443 : 80);
      SocksClient.createConnection({
        proxy: { host: proxyHost, port: proxyPort, type, userId, password },
        command: "connect",
        destination: { host: options.hostname, port },
        timeout: CONNECT_TIMEOUT_MS,
      }).then(
        ({ socket }) => {
          if (!https) {
            callback(null, socket);
            return;
          }
          const servername =
            options.servername ??
            (isIP(options.hostname) ? undefined : options.hostname);
          const secure = tls.connect({
            ...tlsOptions,
            socket,
            servername,
            ALPNProtocols: ["http/1.1"],
          });
          secure.once("secureConnect", () => callback(null, secure));
          secure.once("error", (error) => {
            socket.destroy();
            callback(error, null);
          });
        },
        (error: Error) => callback(error, null),
      );
    },
  }) as unknown as Dispatcher;
}
