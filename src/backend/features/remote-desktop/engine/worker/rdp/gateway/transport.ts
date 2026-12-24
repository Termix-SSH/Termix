import crypto from "node:crypto";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { Duplex } from "node:stream";
import type { ClientRequest, IncomingMessage } from "node:http";
import { WebSocket, createWebSocketStream, type ClientOptions } from "ws";
import { Status } from "../../../protocol.js";
import { channelBinding, checkCertificate } from "./certificate.js";
import { logIn, type Answer, type LoginOptions } from "./login.js";
import { GatewayError, MAX_PACKET } from "./packets.js";

const PATH = "/remoteDesktopGateway/";
const DIAL_TIMEOUT_MS = 15000;
/** Random bytes a gateway sends first on the download channel. */
const SEED_BYTES = 10;
const MAX_COOKIES = 4096;
const MAX_ERROR_PAGE = 64 * 1024;

export interface TransportOptions extends Omit<
  LoginOptions,
  "channelBinding" | "gateway"
> {
  host: string;
  port: number;
  /** Where to dial, when it isn't the gateway's own name (a jump host). */
  dialHost: string;
  dialPort: number;
  /** SHA-256 of a certificate the person confirmed, in hex. */
  trustedCertificate: string;
}

/** Every socket of one gateway connection, so all of them close together. */
export class Sockets {
  private readonly open = new Set<net.Socket>();
  private closed = false;

  add(socket: net.Socket): void {
    if (this.closed) {
      socket.destroy();
      return;
    }
    this.open.add(socket);
    socket.once("close", () => this.open.delete(socket));
  }

  /**
   * TLS owns the socket under it from here on. Node crashes when that one is
   * destroyed first and the TLS socket right after.
   */
  replace(raw: net.Socket, secure: tls.TLSSocket): void {
    this.open.delete(raw);
    this.add(secure);
  }

  destroy(): void {
    this.closed = true;
    for (const socket of this.open) socket.destroy();
  }
}

function dial(o: TransportOptions, sockets: Sockets): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: o.dialHost, port: o.dialPort });
    sockets.add(socket);
    socket.setNoDelay(true);
    socket.setTimeout(DIAL_TIMEOUT_MS, () =>
      socket.destroy(
        new GatewayError(
          "The RD Gateway did not answer",
          Status.UPSTREAM_TIMEOUT,
        ),
      ),
    );
    socket.once("connect", () => {
      socket.setTimeout(0);
      resolve(socket);
    });
    socket.on("error", (error) =>
      reject(
        error instanceof GatewayError
          ? error
          : new GatewayError(
              "Could not reach the RD Gateway",
              Status.UPSTREAM_NOT_FOUND,
            ),
      ),
    );
    socket.once("close", () => reject(closedEarly()));
  });
}

function closedEarly(): GatewayError {
  return new GatewayError("The RD Gateway closed the connection");
}

/** One TLS connection that carries every round of a login. */
class Connection {
  private readonly agent: https.Agent;

  private constructor(
    private readonly o: TransportOptions,
    private readonly socket: tls.TLSSocket,
    private readonly certificate: Buffer,
    private readonly id: string,
    private readonly cookies: Map<string, string>,
  ) {
    this.agent = new https.Agent({ keepAlive: true, maxSockets: 1 });
    let used = false;
    this.agent.createConnection = (_options, done) => {
      if (used) {
        done?.(closedEarly(), undefined as never);
        return undefined;
      }
      used = true;
      return socket;
    };
  }

  static async open(
    o: TransportOptions,
    sockets: Sockets,
    id: string,
    cookies: Map<string, string>,
  ): Promise<Connection> {
    const raw = await dial(o, sockets);
    const socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const secure = tls.connect({
        socket: raw,
        host: o.host,
        ...(net.isIP(o.host) ? {} : { servername: o.host }),
        // checkCertificate decides, before anything is sent.
        rejectUnauthorized: false,
      });
      sockets.replace(raw, secure);
      secure.once("secureConnect", () => resolve(secure));
      secure.on("error", (error) =>
        reject(
          new GatewayError(`TLS with the RD Gateway failed: ${error.message}`),
        ),
      );
      secure.once("close", () => reject(closedEarly()));
    });
    const certificate = checkCertificate(socket, o.host, o.trustedCertificate);
    return new Connection(o, socket, certificate, id, cookies);
  }

  logIn<T extends Answer>(
    request: (headers: Record<string, string>) => Promise<T>,
  ): Promise<T> {
    return logIn(
      (authorization) =>
        request({
          ...this.headers(),
          ...(authorization ? { Authorization: authorization } : {}),
        }),
      {
        ...this.o,
        gateway: this.o.host,
        channelBinding: channelBinding(this.certificate),
      },
    );
  }

  headers(): Record<string, string> {
    const { username, domain } = this.o.account;
    const user = domain ? `${domain}\\${username}` : username;
    const cookies = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    return {
      Accept: "*/*",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
      "User-Agent": "MS-RDGateway/1.0",
      "RDG-Connection-Id": this.id,
      "RDG-Correlation-Id": this.id,
      "RDG-User-Id": Buffer.from(user, "utf16le").toString("base64"),
      ...(cookies ? { Cookie: cookies } : {}),
    };
  }

  /** A load balancer finds its way back with the cookies it set. */
  private keepCookies(response: IncomingMessage): void {
    for (const line of response.headers["set-cookie"] ?? []) {
      const [, name, value] = /^([^=;\s]+)=([^;\r\n]*)/.exec(line) ?? [];
      if (name) this.cookies.set(name, value);
    }
    if (JSON.stringify([...this.cookies]).length > MAX_COOKIES)
      this.cookies.clear();
  }

  private url(scheme: string): string {
    const host = net.isIPv6(this.o.host) ? `[${this.o.host}]` : this.o.host;
    return `${scheme}://${host}:${this.o.port}${PATH}`;
  }

  /** Asks for a WebSocket. An old gateway answers with a plain download. */
  openDownload(
    headers: Record<string, string>,
  ): Promise<Answer & { socket?: WebSocket; response?: IncomingMessage }> {
    return new Promise((resolve, reject) => {
      const options: ClientOptions = {
        agent: this.agent,
        headers,
        perMessageDeflate: false,
        followRedirects: false,
        maxPayload: MAX_PACKET,
        finishRequest: (request: ClientRequest) => {
          request.method = "RDG_OUT_DATA";
          request.end();
        },
      };
      const socket = new WebSocket(this.url("wss"), options);
      let upgraded: Answer | null = null;
      socket.on("upgrade", (response) => {
        this.keepCookies(response);
        upgraded = answerOf(response);
      });
      socket.on("open", () => resolve({ ...upgraded!, socket }));
      socket.on("error", (error) => reject(asGatewayError(error)));
      socket.on("unexpected-response", (_request, response) => {
        this.keepCookies(response);
        const answer = { ...answerOf(response), response };
        if (response.statusCode === 200) resolve(answer);
        else drain(response).then(() => resolve(answer), reject);
      });
    });
  }

  private request(headers: Record<string, string>): ClientRequest {
    return https.request(this.url("https"), {
      agent: this.agent,
      method: "RDG_IN_DATA",
      headers,
    });
  }

  signInUpload(headers: Record<string, string>): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const request = this.request({ ...headers, "Content-Length": "0" });
      request.on("error", (error) => reject(asGatewayError(error)));
      request.on("response", (response) => {
        this.keepCookies(response);
        drain(response).then(() => resolve(answerOf(response)), reject);
      });
      request.end();
    });
  }

  /** The endless request the signed in connection uploads with. */
  upload(): ClientRequest {
    const request = this.request({
      ...this.headers(),
      "Transfer-Encoding": "chunked",
    });
    request.flushHeaders();
    return request;
  }
}

function answerOf(response: IncomingMessage): Answer {
  return {
    status: response.statusCode ?? 0,
    headers: response.headers,
    challenges: response.headersDistinct["www-authenticate"] ?? [],
  };
}

function asGatewayError(error: Error): GatewayError {
  return error instanceof GatewayError
    ? error
    : new GatewayError(`The RD Gateway connection failed: ${error.message}`);
}

/** Reads an answer to its end, so the connection can carry the next request. */
function drain(response: IncomingMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    let size = 0;
    response.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_ERROR_PAGE)
        response.destroy(new GatewayError("The RD Gateway sent too much text"));
    });
    response.on("end", resolve);
    response.on("error", (error) => reject(asGatewayError(error)));
  });
}

function refused(status: number): GatewayError {
  if (status === 404 || status === 405 || status === 501)
    return new GatewayError(
      `No RD Gateway answers at this address (HTTP ${status}). Gateways older than Windows Server 2012 don't work`,
      Status.UPSTREAM_NOT_FOUND,
    );
  if (status === 403)
    return new GatewayError(
      "The RD Gateway refused the connection (HTTP 403)",
      Status.CLIENT_FORBIDDEN,
    );
  return new GatewayError(
    `The RD Gateway answered with HTTP ${status}`,
    status >= 502 && status <= 504
      ? Status.UPSTREAM_UNAVAILABLE
      : Status.UPSTREAM_ERROR,
  );
}

/** Download and upload as two requests, for a gateway without WebSockets. */
class TwoChannels extends Duplex {
  private seed = SEED_BYTES;

  constructor(
    private readonly download: IncomingMessage,
    private readonly uploading: ClientRequest,
  ) {
    super();
    download.on("data", (chunk: Buffer) => {
      const skipped = Math.min(this.seed, chunk.length);
      this.seed -= skipped;
      if (chunk.length > skipped && !this.push(chunk.subarray(skipped)))
        download.pause();
    });
    download.on("end", () => this.push(null));
    for (const side of [download, uploading])
      side.on("error", (error: Error) => this.destroy(asGatewayError(error)));
    uploading.on("response", (response) => {
      response.resume();
      if (response.statusCode !== 200)
        this.destroy(refused(response.statusCode ?? 0));
    });
  }

  override _read(): void {
    this.download.resume();
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (error?: Error | null) => void,
  ): void {
    this.uploading.write(chunk, done);
  }

  override _final(done: () => void): void {
    this.uploading.end(done);
  }

  override _destroy(
    error: Error | null,
    done: (error?: Error | null) => void,
  ): void {
    this.uploading.destroy();
    this.download.destroy();
    done(error);
  }
}

export interface Transport {
  stream: Duplex;
  kind: "websocket" | "http";
  /** The Server header, to tell gateways apart in a log. */
  server: string;
}

/** Signs in to the gateway and returns the byte stream for its packets. */
export async function openTransport(
  o: TransportOptions,
  sockets: Sockets,
): Promise<Transport> {
  const id = `{${crypto.randomUUID()}}`;
  const cookies = new Map<string, string>();
  const down = await Connection.open(o, sockets, id, cookies);
  const answer = await down.logIn((headers) => down.openDownload(headers));
  const server = String(answer.headers.server ?? "").slice(0, 100);
  if (answer.socket)
    return {
      stream: createWebSocketStream(answer.socket),
      kind: "websocket",
      server,
    };
  if (answer.status !== 200 || !answer.response) throw refused(answer.status);

  const up = await Connection.open(o, sockets, id, cookies);
  const accepted = await up.logIn((headers) => up.signInUpload(headers));
  if (accepted.status !== 200) throw refused(accepted.status);
  return {
    stream: new TwoChannels(answer.response, up.upload()),
    kind: "http",
    server,
  };
}
