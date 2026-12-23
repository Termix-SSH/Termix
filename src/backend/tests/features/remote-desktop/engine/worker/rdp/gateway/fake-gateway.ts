import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import type { IncomingMessage } from "node:http";
import { WebSocketServer } from "ws";
import {
  Packet,
  PacketReader,
  encodePacket,
  type GatewayPacket,
} from "../../../../../../../features/remote-desktop/engine/worker/rdp/gateway/packets.js";

const fixtures = new URL("../fixtures/", import.meta.url);
export const key = fs.readFileSync(new URL("gateway-key.pem", fixtures));
export const cert = fs.readFileSync(new URL("gateway-cert.pem", fixtures));

export const u16 = (...values: number[]) =>
  Buffer.concat(
    values.map((v) => {
      const b = Buffer.alloc(2);
      b.writeUInt16LE(v);
      return b;
    }),
  );
export const u32 = (value: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value >>> 0);
  return b;
};

/** The type 2 message of a server that takes NTLMv2. */
export function ntlmChallenge(): Buffer {
  const text = (s: string) => Buffer.from(s, "utf16le");
  const info = Buffer.concat([
    u16(2, 12),
    text("Domain"),
    u16(1, 12),
    text("Server"),
    u32(0),
  ]);
  return Buffer.concat([
    Buffer.from("NTLMSSP\0"),
    u32(2),
    u16(12, 12),
    u32(56),
    u32(0xe28a8233),
    Buffer.from("0123456789abcdef", "hex"),
    Buffer.alloc(8),
    u16(info.length, info.length),
    u32(68),
    Buffer.from([6, 0, 0x70, 0x17, 0, 0, 0, 0x0f]),
    text("Server"),
    info,
  ]);
}

export interface FakeOptions {
  auth?: "none" | "basic" | "ntlm" | "digest";
  refuseLogin?: boolean;
  webSocket?: boolean;
  /** Answers every request with this status instead. */
  status?: number;
  consent?: string;
  /** Replaces what is sent back for a packet type. */
  answers?: Record<number, Buffer | null>;
  cookie?: string;
}

/**
 * An RD Gateway small enough for a test. It reads the requests by hand, since
 * Node's own server refuses the RDG_ methods, and echoes RDP data back.
 */
export class FakeGateway {
  readonly requests: Array<{ method: string; headers: Map<string, string> }> =
    [];
  readonly packets: GatewayPacket[] = [];
  readonly sockets = new Set<net.Socket>();
  /** Sends a packet on the newest tunnel. */
  send: (packet: Buffer) => void = () => {};
  private readonly server: tls.Server;
  private readonly downloads = new Map<string, (data: Buffer) => void>();

  constructor(private readonly o: FakeOptions = {}) {
    this.server = tls.createServer({ key, cert }, (socket) =>
      this.accept(socket),
    );
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    return (this.server.address() as net.AddressInfo).port;
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private accept(socket: tls.TLSSocket): void {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.on("error", () => {});
    let buffered = Buffer.alloc(0);
    let signedIn = !this.o.auth || this.o.auth === "none";
    const reply = (status: string, headers: string[] = [], body = "") =>
      socket.write(
        `HTTP/1.1 ${status}\r\nServer: Fake/1.0\r\n${headers.map((h) => `${h}\r\n`).join("")}Content-Length: ${body.length}\r\n\r\n${body}`,
      );

    const onRequest = (
      method: string,
      headers: Map<string, string>,
      rest: Buffer,
    ): boolean => {
      this.requests.push({ method, headers });
      if (this.o.status) {
        reply(`${this.o.status} No`);
        return true;
      }
      const authorization = headers.get("authorization") ?? "";
      if (!signedIn) {
        const token = Buffer.from(authorization.split(" ")[1] ?? "", "base64");
        if (this.o.auth === "digest") {
          reply("401 No", ['WWW-Authenticate: Digest realm="a, b"']);
          return true;
        }
        if (!authorization) {
          reply(
            "401 No",
            this.o.auth === "ntlm"
              ? ["WWW-Authenticate: NTLM", 'WWW-Authenticate: Basic realm="x"']
              : ['WWW-Authenticate: Basic realm="x"'],
            "log in",
          );
          return true;
        }
        if (this.o.auth === "ntlm" && token[8] === 1) {
          reply("401 No", [
            `WWW-Authenticate: NTLM ${ntlmChallenge().toString("base64")}`,
          ]);
          return true;
        }
        if (this.o.refuseLogin) {
          reply("401 No", [
            `WWW-Authenticate: ${this.o.auth === "ntlm" ? "NTLM" : 'Basic realm="x"'}`,
          ]);
          return true;
        }
        signedIn = true;
      }
      if (method === "RDG_OUT_DATA") {
        if (this.o.webSocket !== false && headers.get("upgrade")) {
          this.upgrade(headers, socket, rest);
          return false;
        }
        const cookie = this.o.cookie ? `Set-Cookie: ${this.o.cookie}\r\n` : "";
        socket.write(
          `HTTP/1.1 200 OK\r\n${cookie}Transfer-Encoding: chunked\r\n\r\n`,
        );
        const chunk = (data: Buffer) => {
          socket.write(`${data.length.toString(16)}\r\n`);
          socket.write(data);
          socket.write("\r\n");
        };
        chunk(Buffer.alloc(10, 0xee));
        this.downloads.set(headers.get("rdg-connection-id")!, chunk);
        return true;
      }
      if (headers.get("transfer-encoding") !== "chunked") {
        reply("200 OK");
        return true;
      }
      const chunk = this.downloads.get(headers.get("rdg-connection-id")!)!;
      const feed = this.tunnel(chunk, () => socket.destroy());
      let pending = rest;
      const unchunk = () => {
        for (;;) {
          const line = pending.indexOf("\r\n");
          if (line < 0) return;
          const length = parseInt(pending.toString("latin1", 0, line), 16);
          if (!length || pending.length < line + 4 + length) return;
          feed(pending.subarray(line + 2, line + 2 + length));
          pending = pending.subarray(line + 4 + length);
        }
      };
      socket.on("data", (data: Buffer) => {
        pending = Buffer.concat([pending, data]);
        unchunk();
      });
      unchunk();
      return false;
    };

    const onData = (data: Buffer) => {
      buffered = Buffer.concat([buffered, data]);
      for (;;) {
        const end = buffered.indexOf("\r\n\r\n");
        if (end < 0) return;
        const [first, ...lines] = buffered
          .toString("latin1", 0, end)
          .split("\r\n");
        const headers = new Map(
          lines.map((line) => {
            const at = line.indexOf(":");
            return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()];
          }),
        );
        const rest = buffered.subarray(end + 4);
        buffered = Buffer.alloc(0);
        socket.off("data", onData);
        if (!onRequest(first.split(" ")[0], headers, rest)) return;
        socket.on("data", onData);
        buffered = Buffer.from(rest);
      }
    };
    socket.on("data", onData);
  }

  private upgrade(
    headers: Map<string, string>,
    socket: net.Socket,
    rest: Buffer,
  ): void {
    const wss = new WebSocketServer({ noServer: true });
    // The method is the one thing ws would refuse.
    const request = {
      method: "GET",
      headers: Object.fromEntries(headers),
    } as unknown as IncomingMessage;
    wss.handleUpgrade(request, socket, rest, (ws) => {
      const feed = this.tunnel(
        (data) => ws.send(data),
        () => ws.close(),
      );
      ws.on("message", (data) => feed(data as Buffer));
      ws.on("error", () => {});
    });
  }

  private tunnel(
    send: (packet: Buffer) => void,
    hangUp: () => void,
  ): (data: Buffer) => void {
    let renewal = false;
    this.send = send;
    const reader = new PacketReader();
    const ok = u32(0);
    const text = Buffer.from(`${this.o.consent ?? ""}\0`, "utf16le");
    const answers: Record<number, Buffer | null> = {
      [Packet.HANDSHAKE_REQUEST]: encodePacket(
        Packet.HANDSHAKE_RESPONSE,
        ok,
        Buffer.from([1, 0]),
        u16(0, 0),
      ),
      [Packet.TUNNEL_CREATE]: encodePacket(
        Packet.TUNNEL_RESPONSE,
        u16(0),
        ok,
        u16(this.o.consent ? 0x13 : 0x3, 0),
        u32(7),
        u32(0x3f),
        ...(this.o.consent ? [u16(text.length), text] : []),
      ),
      [Packet.TUNNEL_AUTH]: encodePacket(
        Packet.TUNNEL_AUTH_RESPONSE,
        ok,
        u16(3, 0),
        u32(0),
        u32(30),
      ),
      [Packet.CHANNEL_CREATE]: encodePacket(
        Packet.CHANNEL_RESPONSE,
        ok,
        u16(1, 0),
        u32(9),
      ),
      ...this.o.answers,
    };
    return (data) => {
      for (const packet of reader.push(Buffer.from(data))) {
        this.packets.push(packet);
        if (packet.type === Packet.TUNNEL_CREATE)
          renewal = packet.body.readUInt16LE(4) === 2;
        if (packet.type === Packet.DATA)
          send(encodePacket(Packet.DATA, packet.body));
        // Windows hangs up here once a renewal passed its policies.
        else if (
          renewal &&
          packet.type === Packet.CHANNEL_CREATE &&
          !this.o.answers?.[packet.type]
        )
          hangUp();
        else if (answers[packet.type]) send(answers[packet.type]!);
      }
    };
  }
}
