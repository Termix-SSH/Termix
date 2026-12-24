import { Status } from "../../../protocol.js";

/** The packets of MS-TSGU's HTTP transport: an 8 byte header, then the body. */
export const Packet = {
  HANDSHAKE_REQUEST: 0x1,
  HANDSHAKE_RESPONSE: 0x2,
  TUNNEL_CREATE: 0x4,
  TUNNEL_RESPONSE: 0x5,
  TUNNEL_AUTH: 0x6,
  TUNNEL_AUTH_RESPONSE: 0x7,
  CHANNEL_CREATE: 0x8,
  CHANNEL_RESPONSE: 0x9,
  DATA: 0xa,
  SERVICE_MESSAGE: 0xb,
  REAUTH: 0xc,
  KEEPALIVE: 0xd,
  CLOSE_CHANNEL: 0x10,
  CLOSE_CHANNEL_RESPONSE: 0x11,
} as const;

const HEADER = 8;
/** The longest real packet is a tunnel answer with two 64 KB strings. */
export const MAX_PACKET = 256 * 1024;
/** Bytes of RDP in one data packet. Its length field stops at 65535. */
export const MAX_DATA = 32 * 1024;

const CAPABILITY_CONSENT = 0x4;
const CAPABILITY_SERVICE_MESSAGE = 0x8;
const CAPABILITY_REAUTH = 0x10;

/** Something the gateway refused or broke, in words for the person. */
export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number = Status.UPSTREAM_ERROR,
  ) {
    super(message);
  }
}

function malformed(): GatewayError {
  return new GatewayError("The RD Gateway sent something that makes no sense");
}

export interface GatewayPacket {
  type: number;
  body: Buffer;
}

/** Cuts the byte stream into packets and refuses lengths no gateway needs. */
export class PacketReader {
  private chunks: Buffer[] = [];
  private size = 0;

  push(chunk: Buffer): GatewayPacket[] {
    this.chunks.push(chunk);
    this.size += chunk.length;
    const out: GatewayPacket[] = [];
    while (this.size >= HEADER) {
      const head = this.peek(HEADER);
      const length = head.readUInt32LE(4);
      if (length < HEADER || length > MAX_PACKET) throw malformed();
      if (this.size < length) break;
      const packet = this.peek(length);
      out.push({
        type: packet.readUInt16LE(0),
        body: packet.subarray(HEADER, length),
      });
      this.chunks = [this.chunks[0].subarray(length), ...this.chunks.slice(1)];
      this.size -= length;
    }
    return out;
  }

  /** The first chunk, joined with the next ones until it has `length` bytes. */
  private peek(length: number): Buffer {
    if (this.chunks[0].length < length)
      this.chunks = [Buffer.concat(this.chunks)];
    return this.chunks[0];
  }
}

/** Reads a body with a check before every field. */
class BodyReader {
  private at = 0;
  constructor(private readonly body: Buffer) {}

  private take(length: number): Buffer {
    if (this.at + length > this.body.length) throw malformed();
    const out = this.body.subarray(this.at, this.at + length);
    this.at += length;
    return out;
  }
  u16(): number {
    return this.take(2).readUInt16LE(0);
  }
  u32(): number {
    return this.take(4).readUInt32LE(0);
  }
  u64(): bigint {
    return this.take(8).readBigUInt64LE(0);
  }
  skip(length: number): void {
    this.take(length);
  }
  bytes(): Buffer {
    return this.take(this.u16());
  }
  text(): string {
    const raw = this.bytes();
    return raw
      .subarray(0, raw.length & ~1)
      .toString("utf16le")
      .replace(/(?<!\0)\0+$/, "");
  }
}

export function encodePacket(type: number, ...parts: Buffer[]): Buffer {
  const head = Buffer.alloc(HEADER);
  head.writeUInt16LE(type, 0);
  const packet = Buffer.concat([head, ...parts]);
  packet.writeUInt32LE(packet.length, 4);
  return packet;
}

function u16(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 2);
  values.forEach((value, i) => out.writeUInt16LE(value, i * 2));
  return out;
}

function u32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value >>> 0, 0);
  return out;
}

function unicode(value: string): Buffer {
  const text = Buffer.from(`${value}\0`, "utf16le");
  return Buffer.concat([u16(text.length), text]);
}

export function handshakeRequest(): Buffer {
  // Version 1.0, client version 0, no extended login.
  return encodePacket(Packet.HANDSHAKE_REQUEST, Buffer.from([1, 0]), u16(0, 0));
}

export function tunnelCreate(reauthContext?: bigint): Buffer {
  const context = Buffer.alloc(reauthContext === undefined ? 0 : 8);
  if (reauthContext !== undefined) context.writeBigUInt64LE(reauthContext);
  return encodePacket(
    Packet.TUNNEL_CREATE,
    u32(CAPABILITY_CONSENT | CAPABILITY_SERVICE_MESSAGE | CAPABILITY_REAUTH),
    u16(reauthContext === undefined ? 0 : 0x2, 0),
    context,
  );
}

export function tunnelAuth(clientName: string): Buffer {
  return encodePacket(Packet.TUNNEL_AUTH, u16(0), unicode(clientName));
}

export function channelCreate(host: string, port: number): Buffer {
  // One name, no other names, and protocol 3 for RDP.
  return encodePacket(
    Packet.CHANNEL_CREATE,
    Buffer.from([1, 0]),
    u16(port, 3),
    unicode(host),
  );
}

export function data(chunk: Buffer): Buffer {
  return encodePacket(Packet.DATA, u16(chunk.length), chunk);
}

export function keepalive(): Buffer {
  return encodePacket(Packet.KEEPALIVE);
}

export function closeChannel(type: number = Packet.CLOSE_CHANNEL): Buffer {
  return encodePacket(type, u32(0));
}

export function readHandshake(body: Buffer): void {
  refuse(new BodyReader(body).u32());
}

/** The consent text the gateway wants read, empty when it has none. */
export function readTunnel(body: Buffer): string {
  const reader = new BodyReader(body);
  reader.skip(2);
  refuse(reader.u32());
  const fields = reader.u16();
  reader.skip(2);
  if (fields & 0x1) reader.skip(4);
  if (fields & 0x2) reader.skip(4);
  // A health check request, which only comes when the client offers one.
  if (fields & 0x4) throw malformed();
  return fields & 0x10 ? reader.text() : "";
}

export function readTunnelAuth(body: Buffer): void {
  refuse(new BodyReader(body).u32());
}

export function readChannel(body: Buffer): void {
  refuse(new BodyReader(body).u32());
}

export function readData(body: Buffer): Buffer {
  return new BodyReader(body).bytes();
}

export function readServiceMessage(body: Buffer): string {
  return new BodyReader(body).text();
}

export function readReauth(body: Buffer): bigint {
  return new BodyReader(body).u64();
}

export function readClose(body: Buffer): number {
  return new BodyReader(body).u32();
}

const NOT_ALLOWED =
  "The RD Gateway does not allow this user to connect. Its connection policy decides who may";

const NOT_REACHABLE_BY_POLICY =
  "The RD Gateway does not allow this user to reach this computer. Its resource policy decides which ones";

const CODES: Record<number, [string, number]> = {
  0x5: [NOT_ALLOWED, Status.CLIENT_FORBIDDEN],
  0x52e: [
    "The RD Gateway refused the login. Check the gateway user name and password",
    Status.CLIENT_UNAUTHORIZED,
  ],
  0x59da: [NOT_REACHABLE_BY_POLICY, Status.CLIENT_FORBIDDEN],
  0x59db: [NOT_ALLOWED, Status.CLIENT_FORBIDDEN],
  0x59dd: [
    "The RD Gateway could not reach the computer. Check its name and port, as seen from the gateway",
    Status.UPSTREAM_NOT_FOUND,
  ],
  0x59e6: [
    "The RD Gateway has no free connections left",
    Status.UPSTREAM_UNAVAILABLE,
  ],
  0x59ed: [
    "The RD Gateway wants a health check of this computer, which Termix can't give",
    Status.CLIENT_FORBIDDEN,
  ],
  0x59f6: [
    "The RD Gateway ended the session because its time limit was reached",
    Status.UPSTREAM_TIMEOUT,
  ],
  0x59f8: [
    "The RD Gateway wants a login cookie from a web page, which Termix can't give",
    Status.CLIENT_UNAUTHORIZED,
  ],
  0x59f9: [
    "The RD Gateway does not accept this kind of login",
    Status.CLIENT_UNAUTHORIZED,
  ],
  0x59fa: [
    "The RD Gateway asked to log in again and refused it",
    Status.CLIENT_UNAUTHORIZED,
  ],
  0x59fb: [NOT_ALLOWED, Status.CLIENT_FORBIDDEN],
  0x59fc: [NOT_REACHABLE_BY_POLICY, Status.CLIENT_FORBIDDEN],
};

/** What a gateway's error code means. It may come as a full HRESULT. */
export function gatewayCodeError(code: number): GatewayError {
  // SEC_E_LOGON_DENIED
  const short =
    code === 0x8009030c ? 0x52e : code >>> 16 === 0x8007 ? code & 0xffff : code;
  const known = CODES[short];
  return known
    ? new GatewayError(...known)
    : new GatewayError(
        `The RD Gateway refused the connection (0x${(code >>> 0).toString(16)})`,
      );
}

function refuse(code: number): void {
  if (code !== 0) throw gatewayCodeError(code);
}

/** Codes a normal end of the session comes with. */
export function endedNormally(code: number): boolean {
  const short = code & 0xffff;
  // ERROR_GRACEFUL_DISCONNECT, ERROR_CONNECTION_ABORTED, already disconnected.
  return code === 0 || [0x4ca, 0x4d4, 0x59df].includes(short);
}
