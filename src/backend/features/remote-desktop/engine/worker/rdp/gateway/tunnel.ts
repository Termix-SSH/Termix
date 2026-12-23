import crypto from "node:crypto";
import { Duplex } from "node:stream";
import { Status } from "../../../protocol.js";
import { GatewayQuestionError } from "./certificate.js";
import * as p from "./packets.js";
import { GatewayError, Packet, PacketReader } from "./packets.js";
import {
  Sockets,
  openTransport,
  type Transport,
  type TransportOptions,
} from "./transport.js";

const SETUP_TIMEOUT_MS = 45000;
/** Proxies in front of a gateway often cut a quiet connection after a minute. */
const KEEPALIVE_MS = 30000;
/** Packets a gateway may send ahead while the tunnel is being made. */
const MAX_WAITING = 16;

export interface GatewayOptions extends TransportOptions {
  target: { host: string; port: number };
  /** Digest of the consent text the person said yes to. */
  consent: string;
  /** False when the client can't show questions. A text is logged then. */
  canAsk: boolean;
}

/** One RDP connection through the gateway, read and written like a socket. */
export class GatewayTunnel extends Duplex {
  private readonly reader = new PacketReader();
  private readonly waiting: p.GatewayPacket[] = [];
  private wake: (() => void) | null = null;
  private failure: Error | null = null;
  private keepalive: NodeJS.Timeout | null = null;
  private open = false;
  /** The second connection while the gateway checks the login again. */
  private renewal: Sockets | null = null;

  constructor(
    private readonly o: GatewayOptions,
    private readonly sockets: Sockets,
    private readonly transport: Transport,
  ) {
    super();
    const { stream } = transport;
    stream.on("data", (chunk: Buffer) => this.receive(chunk));
    stream.on("error", (error: Error) => this.linkEnded(error));
    stream.on("close", () => this.linkEnded(null));
    stream.on("end", () => this.linkEnded(null));
  }

  private linkEnded(error: Error | null): void {
    if (this.open) {
      this.stop(error);
      return;
    }
    this.failure ??=
      error instanceof GatewayError
        ? error
        : new GatewayError("The RD Gateway closed the connection");
    this.wake?.();
  }

  private stop(error: Error | null): void {
    if (error) this.destroy(error);
    else {
      this.push(null);
      // What was read before the end still goes out.
      setImmediate(() => this.destroy());
    }
  }

  private receive(chunk: Buffer): void {
    if (this.destroyed) return;
    try {
      for (const packet of this.reader.push(chunk)) {
        if (this.open) this.handle(packet);
        else if (packet.type !== Packet.KEEPALIVE) this.waiting.push(packet);
      }
      if (!this.open && this.waiting.length > MAX_WAITING)
        throw new GatewayError("The RD Gateway sent too many packets");
    } catch (error) {
      this.linkEnded(error as Error);
    }
    this.wake?.();
  }

  private async answer(request: Buffer, type: number): Promise<Buffer> {
    this.transport.stream.write(request);
    for (;;) {
      const packet = this.waiting.shift();
      if (packet?.type === type) return packet.body;
      if (packet?.type === Packet.SERVICE_MESSAGE) {
        this.serviceMessage(packet.body);
        continue;
      }
      if (packet)
        throw new GatewayError("The RD Gateway answered out of order");
      if (this.failure) throw this.failure;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
  }

  /** The four steps before RDP can flow. */
  async establish(): Promise<void> {
    await this.authorize();
    await this.openChannel();
  }

  /** The same steps for a tunnel that is already open. */
  async renewFor(context: bigint): Promise<void> {
    await this.authorize(context);
    try {
      await this.openChannel();
    } catch (error) {
      // Windows checks the resource policy, then hangs up without an answer.
      if (!this.failure) throw error;
    }
  }

  /** The login and the gateway's connection policy. */
  private async authorize(reauthContext?: bigint): Promise<void> {
    p.readHandshake(
      await this.answer(p.handshakeRequest(), Packet.HANDSHAKE_RESPONSE),
    );
    const text = p.readTunnel(
      await this.answer(p.tunnelCreate(reauthContext), Packet.TUNNEL_RESPONSE),
    );
    if (text) this.askConsent(text);
    p.readTunnelAuth(
      await this.answer(
        p.tunnelAuth(this.o.clientName),
        Packet.TUNNEL_AUTH_RESPONSE,
      ),
    );
  }

  private async openChannel(): Promise<void> {
    const { host, port } = this.o.target;
    p.readChannel(
      await this.answer(p.channelCreate(host, port), Packet.CHANNEL_RESPONSE),
    );
    this.open = true;
    this.keepalive = setInterval(
      () => this.transport.stream.write(p.keepalive()),
      KEEPALIVE_MS,
    );
    // Data can come in the same read as the channel's answer.
    try {
      for (const packet of this.waiting.splice(0)) this.handle(packet);
    } catch (error) {
      this.stop(error as Error);
    }
    if (this.failure) this.stop(null);
  }

  private askConsent(text: string): void {
    const digest = crypto.createHash("sha256").update(text).digest("hex");
    if (this.o.consent === digest) return;
    if (!this.o.canAsk) {
      this.o.log("RD Gateway message", { text });
      return;
    }
    throw new GatewayQuestionError(
      "The RD Gateway has a message to accept first",
      { kind: "consent", gateway: this.o.host, text, digest },
    );
  }

  private serviceMessage(body: Buffer): void {
    this.o.log("RD Gateway message", { text: p.readServiceMessage(body) });
  }

  private handle({ type, body }: p.GatewayPacket): void {
    switch (type) {
      case Packet.DATA:
        if (!this.push(p.readData(body))) this.transport.stream.pause();
        break;
      case Packet.SERVICE_MESSAGE:
        this.serviceMessage(body);
        break;
      case Packet.REAUTH:
        void this.renew(p.readReauth(body));
        break;
      case Packet.CLOSE_CHANNEL: {
        const code = p.readClose(body);
        this.transport.stream.write(
          p.closeChannel(Packet.CLOSE_CHANNEL_RESPONSE),
        );
        this.stop(p.endedNormally(code) ? null : p.gatewayCodeError(code));
        break;
      }
      case Packet.CLOSE_CHANNEL_RESPONSE:
        this.stop(null);
        break;
      default:
        break;
    }
  }

  /** The gateway checks its policies again on a second, short connection. */
  private async renew(context: bigint): Promise<void> {
    if (this.renewal || this.destroyed) return;
    const sockets = new Sockets();
    this.renewal = sockets;
    try {
      const transport = await openTransport(this.o, sockets);
      const second = new GatewayTunnel(this.o, sockets, transport);
      second.on("error", () => {});
      await second.renewFor(context);
      second.destroy();
      this.o.log("RD Gateway login renewed");
    } catch (error) {
      sockets.destroy();
      this.o.log("RD Gateway login could not be renewed", {
        error: (error as Error).message,
      });
    } finally {
      this.renewal = null;
    }
  }

  private closeTransport(): void {
    if (this.keepalive) clearInterval(this.keepalive);
    this.keepalive = null;
    this.transport.stream.on("error", () => {});
    this.transport.stream.end();
  }

  override _read(): void {
    this.transport.stream.resume();
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (error?: Error | null) => void,
  ): void {
    const packets: Buffer[] = [];
    for (let at = 0; at < chunk.length; at += p.MAX_DATA)
      packets.push(p.data(chunk.subarray(at, at + p.MAX_DATA)));
    packets.forEach((packet, i) => {
      if (i < packets.length - 1) this.transport.stream.write(packet);
      else this.transport.stream.write(packet, done);
    });
    if (!packets.length) done();
  }

  override _final(done: () => void): void {
    if (this.open) this.transport.stream.write(p.closeChannel());
    done();
  }

  override _destroy(
    error: Error | null,
    done: (error?: Error | null) => void,
  ): void {
    this.renewal?.destroy();
    this.closeTransport();
    // Give the goodbye a moment, then drop whatever is left.
    setTimeout(() => this.sockets.destroy(), 500).unref?.();
    done(error);
  }
}

/** Opens a tunnel to the target. Aborting closes every socket. */
export async function connectGateway(
  o: GatewayOptions,
  signal: AbortSignal,
): Promise<GatewayTunnel> {
  const sockets = new Sockets();
  let stop: (error: Error) => void = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = reject;
  });
  const onAbort = () => stop(new GatewayError("The connection was closed"));
  const timer = setTimeout(
    () =>
      stop(
        new GatewayError(
          "The RD Gateway took too long to answer",
          Status.UPSTREAM_TIMEOUT,
        ),
      ),
    SETUP_TIMEOUT_MS,
  );
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  const open = async () => {
    const transport = await openTransport(o, sockets);
    const tunnel = new GatewayTunnel(o, sockets, transport);
    await tunnel.establish();
    o.log("RD Gateway connected", {
      transport: transport.kind,
      server: transport.server || "unknown",
    });
    return tunnel;
  };
  const opening = open();
  opening.catch(() => {});
  try {
    return await Promise.race([opening, stopped]);
  } catch (error) {
    sockets.destroy();
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
