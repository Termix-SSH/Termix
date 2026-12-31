/**
 * One connection to a directory. The socket is opened and secured here and
 * then handed to ldapts, which only ever sees that one socket: on its own it
 * would reconnect without TLS after a dropped StartTLS connection.
 */

import net from "node:net";
import tls from "node:tls";
import type { Client, Entry } from "ldapts";
import type { LdapConfig } from "./types.js";

export type DirectoryStage = "connect" | "tls" | "bind" | "search";

/** What went wrong, and in which part of the conversation. */
export class DirectoryError extends Error {
  constructor(
    readonly stage: DirectoryStage,
    message: string,
    /** The LDAP result code, when the server answered and said no. */
    readonly code: number | null = null,
  ) {
    super(message);
    this.name = "DirectoryError";
  }
}

const CONNECT_TIMEOUT_MS = 10_000;
const OPERATION_TIMEOUT_MS = 15_000;
/** All the connections of one sign in or test together. */
export const TOTAL_TIMEOUT_MS = 30_000;
/** More than any user or group search needs. */
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_STARTTLS_BYTES = 16 * 1024;

/** ExtendedRequest, message 1, OID 1.3.6.1.4.1.1466.20037. */
const STARTTLS_REQUEST = Buffer.concat([
  Buffer.from([0x30, 0x1d, 0x02, 0x01, 0x01, 0x77, 0x18, 0x80, 0x16]),
  Buffer.from("1.3.6.1.4.1.1466.20037", "ascii"),
]);

export interface Directory {
  bind(dn: string, password: string): Promise<void>;
  search(
    base: string,
    options: { filter: string; attributes: string[]; sizeLimit?: number },
  ): Promise<Entry[]>;
  close(): void;
}

function messageOf(error: unknown): string {
  const { code, message, name } = (error ?? {}) as {
    code?: string | number;
    message?: string;
    name?: string;
  };
  // A number is the server's answer, a string is a socket or TLS problem.
  if (code === 49) return "Wrong name or password";
  if (typeof code === "number" && /^\s*Code:/.test(message ?? "")) {
    return `${name} (code ${code})`;
  }
  // Node adds advice for its own command line to these.
  if (/SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)/.test(String(code))) {
    return "The certificate is not trusted. Add the CA certificate that signed it";
  }
  return message || String(code || error);
}

/** Host and port from what an admin typed, which may be a whole URL. */
export function directoryAddress(config: LdapConfig): {
  host: string;
  port: number;
} {
  let host = String(config.host ?? "")
    .trim()
    .replace(/^ldaps?:\/\//i, "")
    .replace(/(?<!\/)\/+$/, "");
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  return { host, port: Number(config.port) || (config.useTLS ? 636 : 389) };
}

/** Certificates are checked against the host unless an admin said not to. */
export function directoryTlsOptions(config: LdapConfig): tls.ConnectionOptions {
  const { host } = directoryAddress(config);
  const ca = config.tlsCaCert?.trim();
  return {
    host,
    ...(net.isIP(host) ? {} : { servername: host }),
    rejectUnauthorized: config.tlsSkipVerify !== true,
    ...(ca ? { ca: [ca] } : {}),
  };
}

/** Waits for one event, with the socket's error or a timeout as the failure. */
function waitFor(
  socket: net.Socket,
  event: string,
  stage: DirectoryStage,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error?: DirectoryError) => {
      clearTimeout(timer);
      socket.off(event, onEvent);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (error) {
        socket.on("error", () => {});
        socket.destroy();
        reject(error);
      } else resolve();
    };
    const onEvent = () => done();
    const onError = (error: Error) =>
      done(new DirectoryError(stage, messageOf(error)));
    const onClose = () =>
      done(new DirectoryError(stage, "The server closed the connection"));
    const timer = setTimeout(
      () => done(new DirectoryError(stage, "Timed out")),
      timeoutMs,
    );
    socket.once(event, onEvent);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

/** Tag, content and end of the BER element at an offset, null when cut off. */
function readElement(data: Buffer, offset: number) {
  if (data.length < offset + 2) return null;
  let length = data[offset + 1];
  let start = offset + 2;
  if (length & 0x80) {
    const size = length & 0x7f;
    if (size === 0 || size > 4) throw new Error("Bad length");
    if (data.length < start + size) return null;
    length = data.readUIntBE(start, size);
    start += size;
  }
  if (length > MAX_STARTTLS_BYTES) throw new Error("Answer too long");
  const end = start + length;
  if (data.length < end) return null;
  return { tag: data[offset], start, end, content: data.subarray(start, end) };
}

/**
 * The result code of a StartTLS answer, or null while it is incomplete.
 * Anything after the answer came in the clear and must not be trusted, so it
 * fails the whole connection.
 */
export function readStartTlsAnswer(data: Buffer): number | null {
  if (data.length > 0 && data[0] !== 0x30) {
    throw new Error("Not an LDAP answer");
  }
  const message = readElement(data, 0);
  if (!message) return null;
  if (data.length !== message.end) throw new Error("Data before TLS started");
  const id = readElement(message.content, 0);
  const response = id && readElement(message.content, id.end);
  const code = response && readElement(response.content, 0);
  if (
    id?.tag !== 0x02 ||
    id.content.length !== 1 ||
    id.content[0] !== 1 ||
    response?.tag !== 0x78 ||
    code?.tag !== 0x0a ||
    code.content.length !== 1
  ) {
    throw new Error("Unexpected answer to StartTLS");
  }
  return code.content[0];
}

function requestStartTls(socket: net.Socket, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let received = Buffer.alloc(0);
    const done = (problem?: string) => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (problem === undefined) return resolve();
      socket.on("error", () => {});
      socket.destroy();
      reject(new DirectoryError("tls", problem));
    };
    const onData = (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      try {
        const code = readStartTlsAnswer(received);
        if (code === null) return;
        done(code === 0 ? undefined : `StartTLS refused (code ${code})`);
      } catch (error) {
        done(messageOf(error));
      }
    };
    const onError = (error: Error) => done(messageOf(error));
    const onClose = () => done("The server closed the connection");
    const timer = setTimeout(() => done("Timed out"), timeoutMs);
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    socket.write(STARTTLS_REQUEST);
  });
}

async function openSocket(
  config: LdapConfig,
  left: () => number,
): Promise<net.Socket> {
  const { host, port } = directoryAddress(config);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DirectoryError("connect", "Host or port is not valid");
  }
  const socket = net.connect({ host, port });
  await waitFor(socket, "connect", "connect", left());
  if (!config.useTLS && !config.startTLS) return socket;
  if (!config.useTLS) await requestStartTls(socket, left());

  let secure: tls.TLSSocket;
  try {
    secure = tls.connect({ ...directoryTlsOptions(config), socket });
  } catch (error) {
    socket.on("error", () => {});
    socket.destroy();
    throw new DirectoryError("tls", messageOf(error));
  }
  await waitFor(secure, "secureConnect", "tls", left());
  return secure;
}

/** Opens a connection that is gone by `deadline`, whatever the server does. */
export async function openDirectory(
  config: LdapConfig,
  deadline: number = Date.now() + TOTAL_TIMEOUT_MS,
): Promise<Directory> {
  const { Client, ResultCodeError } = await import("ldapts");
  const left = () =>
    Math.max(1, Math.min(CONNECT_TIMEOUT_MS, deadline - Date.now()));
  const socket = await openSocket(config, left);

  socket.on("error", () => {});
  let received = 0;
  let cutOff: string | null = null;
  const cut = (reason: string) => {
    cutOff ??= reason;
    socket.destroy();
  };
  socket.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (received > MAX_BYTES) cut("The server sent too much data");
  });
  const timer = setTimeout(
    () => cut("Timed out"),
    Math.max(1, deadline - Date.now()),
  );
  socket.once("close", () => clearTimeout(timer));

  let handedOver = false;
  const client: Client = new Client({
    // Never dialed: the socket below is the only connection it gets.
    url: "ldap://directory",
    timeout: OPERATION_TIMEOUT_MS,
    createConnection: (() => {
      if (handedOver || socket.destroyed) {
        throw new Error("The connection was closed");
      }
      handedOver = true;
      return socket;
    }) as unknown as typeof net.connect,
  });

  async function run<T>(stage: DirectoryStage, work: () => Promise<T>) {
    try {
      const result = await work();
      if (cutOff) throw new Error(cutOff);
      return result;
    } catch (error) {
      if (error instanceof DirectoryError) throw error;
      throw new DirectoryError(
        stage,
        cutOff ?? messageOf(error),
        !cutOff && error instanceof ResultCodeError ? error.code : null,
      );
    }
  }

  return {
    bind: (dn, password) =>
      run("bind", async () => {
        // A bind without a name or password is anonymous and would succeed.
        if (!dn || !password) {
          throw new DirectoryError("bind", "A name and password are needed");
        }
        await client.bind(dn, password);
      }),
    search: (base, { filter, attributes, sizeLimit }) =>
      run("search", async () => {
        const { searchEntries } = await client.search(base, {
          scope: "sub",
          filter,
          attributes,
          ...(sizeLimit ? { sizeLimit } : {}),
          timeLimit: Math.ceil(OPERATION_TIMEOUT_MS / 1000),
        });
        return searchEntries;
      }),
    close: () => {
      clearTimeout(timer);
      if (handedOver) {
        void client.unbind().catch(() => {});
      } else {
        socket.destroy();
      }
    },
  };
}

/** A text attribute's first value, matched by its exact name. */
export function firstValue(entry: Entry, key: string): string {
  const value = entry[key];
  const first = Array.isArray(value) ? value[0] : value;
  if (Buffer.isBuffer(first)) return first.toString("utf8");
  return typeof first === "string" ? first : "";
}

/** The attribute's name as the server wrote it, matched without case. */
export function attributeName(entry: Entry, key: string): string | null {
  if (firstValue(entry, key)) return key;
  const wanted = key.toLowerCase();
  return (
    Object.keys(entry).find(
      (name) =>
        name !== "dn" &&
        name.toLowerCase() === wanted &&
        !!firstValue(entry, name),
    ) ?? null
  );
}
