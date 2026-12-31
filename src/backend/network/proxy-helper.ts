import { getErrorMessage } from "../utils/error-message.js";
import { SocksClient, type SocksClientOptions } from "socks";
import { once } from "events";
import net from "net";
import tls from "tls";
import dns from "dns/promises";
import { sshLogger } from "../logging/logger.js";
import { isBlockedAddress } from "./safe-outbound-fetch.js";
import type { ProxyNode } from "../../types/index.js";

/**
 * Resolves a name once and checks every answer. Callers connect to the
 * address this returns, so a second lookup can't send them somewhere else.
 */
async function resolveChecked(host: string): Promise<string> {
  const bare = host.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) {
    if (isBlockedAddress(bare)) {
      throw new Error("Proxy target address is not allowed");
    }
    return bare;
  }

  const answers = await dns.lookup(bare, { all: true, verbatim: true });
  if (answers.length === 0) {
    throw new Error("Proxy target did not resolve");
  }
  if (answers.some(({ address }) => isBlockedAddress(address))) {
    throw new Error("Proxy target address is not allowed");
  }
  return answers[0].address;
}

const PROXY_TIMEOUT_MS = 15_000;

/** The socks client takes 4 or 5; the host editor stores "socks4" or "socks5". */
function socksVersion(type: ProxyNode["type"] | undefined): 4 | 5 {
  return type === 4 || type === "socks4" ? 4 : 5;
}

export interface SOCKS5Config {
  useSocks5?: boolean;
  socks5Host?: string;
  socks5Port?: number;
  socks5Username?: string;
  socks5Password?: string;
  socks5ProxyChain?: ProxyNode[];
}

export async function createSocks5Connection(
  targetHost: string,
  targetPort: number,
  socks5Config: SOCKS5Config,
): Promise<net.Socket | null> {
  if (!socks5Config.useSocks5) return null;

  if (socks5Config.socks5ProxyChain?.length) {
    return holdData(
      await createMixedProxyChainConnection(
        targetHost,
        targetPort,
        socks5Config.socks5ProxyChain,
      ),
    );
  }
  if (socks5Config.socks5Host) {
    return holdData(
      await createSingleProxyConnection(targetHost, targetPort, socks5Config),
    );
  }
  return null;
}

/**
 * An SSH server speaks first, often before the caller listens. The socks
 * client hands early bytes to whoever listens one tick after it connects, so
 * they are caught here and kept in the paused socket.
 */
async function holdData(socket: net.Socket): Promise<net.Socket> {
  const early: Buffer[] = [];
  const keep = (chunk: Buffer) => early.push(chunk);
  socket.on("data", keep);
  // The caller finds a socket that broke by now when it starts to use it.
  socket.on("error", () => undefined);
  await new Promise((resolve) => setImmediate(resolve));
  socket.pause();
  socket.off("data", keep);
  if (early.length > 0) socket.unshift(Buffer.concat(early));
  return socket;
}

async function createSingleProxyConnection(
  targetHost: string,
  targetPort: number,
  socks5Config: SOCKS5Config,
): Promise<net.Socket> {
  const socksOptions: SocksClientOptions = {
    proxy: {
      host: socks5Config.socks5Host!,
      port: socks5Config.socks5Port || 1080,
      type: 5,
      userId: socks5Config.socks5Username,
      password: socks5Config.socks5Password,
    },
    command: "connect",
    destination: {
      host: targetHost,
      port: targetPort,
    },
    timeout: PROXY_TIMEOUT_MS,
  };

  try {
    const info = await SocksClient.createConnection(socksOptions);

    return info.socket;
  } catch (error) {
    sshLogger.error("SOCKS5 connection failed", error, {
      operation: "socks5_connect_failed",
      proxyHost: socks5Config.socks5Host,
      proxyPort: socks5Config.socks5Port || 1080,
      targetHost,
      targetPort,
      errorMessage: getErrorMessage(error),
    });
    throw error;
  }
}

/** More than any proxy answers before the empty line. */
const MAX_CONNECT_ANSWER = 64 * 1024;

function createHttpConnectConnection(
  targetHost: string,
  targetPort: number,
  proxyHost: string,
  proxyPort: number,
  username?: string,
  password?: string,
  existingSocket?: net.Socket,
): Promise<net.Socket> {
  // The address is written into the request line as it is.
  if (!/^[^\s\u0000-\u001f\u007f/?#@\\]+$/.test(targetHost)) {
    throw new Error("The host address is not valid");
  }
  return new Promise<net.Socket>((resolve, reject) => {
    const socket = existingSocket ?? net.connect(proxyPort, proxyHost);
    let answer = Buffer.alloc(0);

    const stopListening = () => {
      clearTimeout(timeout);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const fail = (message: string) => {
      stopListening();
      socket.on("error", () => undefined);
      socket.destroy();
      reject(new Error(message));
    };
    const onError = (error: Error) =>
      fail(`HTTP CONNECT proxy error: ${error.message}`);
    const onClose = () => fail("HTTP CONNECT proxy closed the connection");
    const timeout = setTimeout(
      () =>
        fail(
          `HTTP CONNECT proxy timeout connecting to ${proxyHost}:${proxyPort}`,
        ),
      PROXY_TIMEOUT_MS,
    );

    function sendConnect() {
      const authority =
        net.isIP(targetHost) === 6
          ? `[${targetHost}]:${targetPort}`
          : `${targetHost}:${targetPort}`;
      let request = `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n`;
      if (username && password) {
        const credentials = Buffer.from(`${username}:${password}`).toString(
          "base64",
        );
        request += `Proxy-Authorization: Basic ${credentials}\r\n`;
      }
      socket.write(`${request}\r\n`);
    }

    function onData(chunk: Buffer) {
      answer = Buffer.concat([answer, chunk]);
      const headerEnd = answer.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        if (answer.length > MAX_CONNECT_ANSWER) {
          fail("HTTP CONNECT proxy answer is too long");
        }
        return;
      }

      const statusLine = answer.toString("latin1", 0, answer.indexOf("\r\n"));
      const statusCode = parseInt(statusLine.split(" ")[1], 10);
      if (statusCode !== 200) {
        fail(`HTTP CONNECT proxy returned ${statusCode}: ${statusLine}`);
        return;
      }
      stopListening();
      // What follows the answer already comes from the target.
      socket.pause();
      const rest = answer.subarray(headerEnd + 4);
      if (rest.length > 0) socket.unshift(rest);
      resolve(socket);
    }

    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    if (existingSocket) {
      existingSocket.resume();
      sendConnect();
    } else {
      socket.once("connect", sendConnect);
    }
  });
}

/** A connection to the target through a proxy given as a URL. */
export async function connectThroughProxy(
  proxyUrl: string,
  targetHost: string,
  targetPort: number,
): Promise<net.Socket> {
  const proxy = new URL(proxyUrl);
  const host = proxy.hostname.replace(/^\[|\]$/g, "");
  const username = decodeURIComponent(proxy.username) || undefined;
  const password = decodeURIComponent(proxy.password) || undefined;

  if (proxy.protocol.startsWith("socks")) {
    const { socket } = await SocksClient.createConnection({
      proxy: {
        host,
        port: Number(proxy.port) || 1080,
        type: /^socks4/.test(proxy.protocol) ? 4 : 5,
        userId: username,
        password,
      },
      command: "connect",
      destination: { host: targetHost, port: targetPort },
      timeout: PROXY_TIMEOUT_MS,
    });
    return socket;
  }

  const secure = proxy.protocol === "https:";
  const port = Number(proxy.port) || (secure ? 443 : 80);
  let toProxy: net.Socket | undefined;
  if (secure) {
    const servername = net.isIP(host) ? undefined : host;
    const connecting = tls.connect({ host, port, servername });
    connecting.setTimeout(PROXY_TIMEOUT_MS, () =>
      connecting.destroy(new Error("The proxy did not answer in time")),
    );
    await once(connecting, "secureConnect");
    connecting.setTimeout(0);
    toProxy = connecting;
  }
  return createHttpConnectConnection(
    targetHost,
    targetPort,
    host,
    port,
    username,
    password,
    toProxy,
  );
}

async function createMixedProxyChainConnection(
  targetHost: string,
  targetPort: number,
  proxyChain: ProxyNode[],
): Promise<net.Socket> {
  // The socks client only chains two or more.
  const socksOnly = proxyChain.every((p) => p.type !== "http");
  if (socksOnly && proxyChain.length > 1) {
    return createPureSocksChainConnection(targetHost, targetPort, proxyChain);
  }

  return createHopByHopConnection(targetHost, targetPort, proxyChain);
}

async function createPureSocksChainConnection(
  targetHost: string,
  targetPort: number,
  proxyChain: ProxyNode[],
): Promise<net.Socket> {
  try {
    const info = await SocksClient.createConnectionChain({
      proxies: proxyChain.map((p) => ({
        host: p.host,
        port: p.port,
        type: socksVersion(p.type),
        userId: p.username,
        password: p.password,
        timeout: 10000,
      })),
      command: "connect",
      destination: {
        host: targetHost,
        port: targetPort,
      },
    });
    return info.socket;
  } catch (error) {
    sshLogger.error("SOCKS proxy chain connection failed", error, {
      operation: "socks5_chain_connect_failed",
      chainLength: proxyChain.length,
      targetHost,
      targetPort,
      errorMessage: getErrorMessage(error),
    });
    throw error;
  }
}

async function createHopByHopConnection(
  targetHost: string,
  targetPort: number,
  proxyChain: ProxyNode[],
): Promise<net.Socket> {
  let currentSocket: net.Socket | null = null;

  try {
    for (let i = 0; i < proxyChain.length; i++) {
      const node = proxyChain[i];
      const isLast = i === proxyChain.length - 1;
      const nextTarget = isLast
        ? { host: targetHost, port: targetPort }
        : { host: proxyChain[i + 1].host, port: proxyChain[i + 1].port };

      if (node.type === "http") {
        currentSocket = await createHttpConnectConnection(
          nextTarget.host,
          nextTarget.port,
          node.host,
          node.port,
          node.username,
          node.password,
          currentSocket ?? undefined,
        );
      } else {
        const socksOptions: SocksClientOptions = {
          proxy: {
            host: node.host,
            port: node.port,
            type: socksVersion(node.type),
            userId: node.username,
            password: node.password,
          },
          command: "connect",
          destination: nextTarget,
          timeout: 10000,
        };
        if (currentSocket) {
          socksOptions.existing_socket = currentSocket;
        }
        const connecting = SocksClient.createConnection(socksOptions);
        // The hop before left it paused, and the socks client only listens.
        currentSocket?.resume();
        currentSocket = (await connecting).socket;
      }
    }

    if (!currentSocket) {
      throw new Error("Proxy chain produced no socket");
    }
    return currentSocket;
  } catch (error) {
    if (currentSocket) {
      currentSocket.destroy();
    }
    sshLogger.error("Mixed proxy chain connection failed", error, {
      operation: "mixed_chain_connect_failed",
      chainLength: proxyChain.length,
      targetHost,
      targetPort,
      errorMessage: getErrorMessage(error),
    });
    throw error;
  }
}

export async function testProxyConnectivity(options: {
  singleProxy?: {
    host: string;
    port: number;
    type?: 4 | 5 | "http";
    username?: string;
    password?: string;
  };
  proxyChain?: ProxyNode[];
  testTarget?: { host: string; port: number };
}): Promise<{ success: boolean; latencyMs: number }> {
  const requested = options.testTarget ?? { host: "google.com", port: 443 };
  const target = {
    host: await resolveChecked(requested.host),
    port: requested.port,
  };
  const singleProxy = options.singleProxy
    ? {
        ...options.singleProxy,
        host: await resolveChecked(options.singleProxy.host),
      }
    : undefined;
  const proxyChain: ProxyNode[] | undefined = options.proxyChain
    ? await Promise.all(
        options.proxyChain.map(async (node) => ({
          ...node,
          host: await resolveChecked(node.host),
        })),
      )
    : undefined;

  const start = Date.now();

  let socket: net.Socket | null = null;
  try {
    if (proxyChain && proxyChain.length > 0) {
      socket = await createMixedProxyChainConnection(
        target.host,
        target.port,
        proxyChain,
      );
    } else if (singleProxy) {
      const proxy = singleProxy;
      if (proxy.type === "http") {
        socket = await createHttpConnectConnection(
          target.host,
          target.port,
          proxy.host,
          proxy.port,
          proxy.username,
          proxy.password,
        );
      } else {
        const socksOptions: SocksClientOptions = {
          proxy: {
            host: proxy.host,
            port: proxy.port,
            type: socksVersion(proxy.type),
            userId: proxy.username,
            password: proxy.password,
          },
          command: "connect",
          destination: target,
          timeout: 10000,
        };
        const info = await SocksClient.createConnection(socksOptions);
        socket = info.socket;
      }
    } else {
      throw new Error("No proxy configuration provided");
    }

    const latencyMs = Date.now() - start;
    socket.destroy();
    return { success: true, latencyMs };
  } catch (error) {
    if (socket) socket.destroy();
    throw error;
  }
}
