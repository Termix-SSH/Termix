import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import net from "node:net";
import { RemoteStopError } from "../limits.js";
import {
  aesCmac,
  Cipher,
  cipherKeyBytes,
  deriveKey,
  isGcm,
  nonceBytes,
  randomBytes,
  seal,
  unseal,
} from "./crypto.js";
import { authenticateToken, negotiateToken, type NtlmLogin } from "./ntlm.js";
import {
  badAnswer,
  Command,
  CREDIT_BYTES,
  Flag,
  HEADER,
  MAX_FRAME,
  MAX_IO,
  pack,
  Reader,
  sliceAt,
  SmbStatusError,
  Status,
} from "./wire.js";

const DIALECTS = [0x0210, 0x0300, 0x0302, 0x0311];
const PLAIN = Buffer.from([0xfe, 0x53, 0x4d, 0x42]);
const SEALED = Buffer.from([0xfd, 0x53, 0x4d, 0x42]);
const LARGE_MTU = 0x4;
const ENCRYPTION = 0x40;
const SIGNING = 0x1 | 0x2;
const CIPHERS = [
  Cipher.aes128Gcm,
  Cipher.aes256Gcm,
  Cipher.aes128Ccm,
  Cipher.aes256Ccm,
];
/** Enough for several big reads at once. */
const CREDITS = 256;
const MAX_CREDITS = 8192;
const NO_MESSAGE = 0xffffffffffffffffn;
const VALIDATE_NEGOTIATE = 0x00140204;

export interface Reply {
  status: number;
  treeId: number;
  sessionId: bigint;
  /** The whole message, header first, since offsets count from there. */
  data: Buffer;
}

interface Waiting {
  command: number;
  sealed: boolean;
  resolve: (reply: Reply) => void;
  reject: (error: Error) => void;
}

interface RequestOptions {
  treeId?: number;
  /** Bytes read or written, which decides how many credits it costs. */
  payload?: number;
  /** File bytes to send behind the body. */
  file?: Buffer;
  /** The share asks for encryption. */
  seal?: boolean;
  /** Statuses that are answers here, not errors. */
  allow?: number[];
}

export interface SmbConnectOptions {
  host: string;
  port: number;
  login: NtlmLogin;
  timeoutMs?: number;
}

const sha512 = (...parts: Buffer[]) => {
  const hash = createHash("sha512");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

/**
 * One SMB 2.1 to 3.1.1 connection with one login on it. Everything is signed
 * once logged in, and encrypted when the server or share asks for it or when
 * it costs no more than signing. SMB 1 is never spoken.
 */
export class SmbConnection {
  private readonly socket: net.Socket;
  private readonly waiting = new Map<bigint, Waiting>();
  private readonly creditQueue: Array<{ charge: number; go: () => void }> = [];
  private credits = 1;
  private inFlight = 0;
  private messageId = 0n;
  private failure: Error | null = null;

  private readonly header = Buffer.alloc(4);
  private headerBytes = 0;
  private frame: Buffer | null = null;
  private frameBytes = 0;
  /** The last sealed frame, used again for the next one. */
  private spare: Buffer = Buffer.alloc(0);

  private readonly clientId = randomBytes(16);
  private serverId = Buffer.alloc(16);
  private serverSecurity = 0;
  private serverCapabilities = 0;
  private dialect = 0;
  private cipher = 0;
  private maxRead = CREDIT_BYTES;
  private maxWrite = CREDIT_BYTES;
  private greeting: Buffer = Buffer.alloc(64);

  private sessionId = 0n;
  private signKey: Buffer | null = null;
  private sealKey: Buffer | null = null;
  private unsealKey: Buffer | null = null;
  private sealAll = false;
  private nonce = 0n;

  private readonly watchdog: NodeJS.Timeout;
  private progress = 0;
  private idleSince = Date.now();

  private constructor(private readonly options: SmbConnectOptions) {
    const timeoutMs = options.timeoutMs ?? 30_000;
    this.socket = net.connect({
      host: options.host,
      port: options.port,
      // One buffer for everything that comes in, copied out in receive.
      onread: {
        buffer: Buffer.alloc(256 * 1024),
        callback: (bytes, buffer) => {
          try {
            this.receive((buffer as Buffer).subarray(0, bytes));
          } catch (error) {
            this.fail(error as Error);
          }
          return true;
        },
      },
    });
    this.socket.setNoDelay(true);
    this.socket.on("error", (error: NodeJS.ErrnoException) => {
      // A dropped connection says so in the close event that follows.
      if (error.code === "ECONNRESET" || error.code === "EPIPE") return;
      this.fail(error);
    });
    this.socket.on("close", () =>
      this.fail(
        new RemoteStopError(
          this.dialect
            ? "The SMB server closed the connection"
            : "The server closed the connection. It may only speak SMB 1, which Termix does not support",
        ),
      ),
    );
    this.watchdog = setInterval(
      () => this.checkProgress(timeoutMs),
      Math.min(1000, timeoutMs / 4),
    );
    this.watchdog.unref();
  }

  static async open(options: SmbConnectOptions): Promise<SmbConnection> {
    const connection = new SmbConnection(options);
    try {
      await connection.negotiate();
      await connection.logIn();
      return connection;
    } catch (error) {
      connection.close();
      throw error;
    }
  }

  get closed(): boolean {
    return this.failure !== null;
  }

  close(): void {
    this.fail(new RemoteStopError("The SMB connection was closed"));
  }

  /** The largest read or write that leaves room for others beside it. */
  ioSize(kind: "read" | "write"): number {
    const server = kind === "read" ? this.maxRead : this.maxWrite;
    if (!(this.serverCapabilities & LARGE_MTU)) {
      return Math.min(server, CREDIT_BYTES);
    }
    const share = Math.max(1, Math.floor((this.credits + this.inFlight) / 4));
    return Math.min(server, MAX_IO, share * CREDIT_BYTES);
  }

  async request(
    command: number,
    body: Buffer,
    what: string,
    options: RequestOptions = {},
  ): Promise<Reply> {
    const reply = await this.send(command, body, options);
    if (
      reply.status !== Status.success &&
      !options.allow?.includes(reply.status)
    ) {
      throw new SmbStatusError(reply.status, what);
    }
    return reply;
  }

  private async send(
    command: number,
    body: Buffer,
    options: RequestOptions,
    onSent?: (message: Buffer) => void,
  ): Promise<Reply> {
    const charge = Math.max(
      1,
      Math.ceil((options.payload ?? 0) / CREDIT_BYTES),
    );
    await this.takeCredits(charge);
    if (this.failure) throw this.failure;
    const id = this.messageId;
    this.messageId += BigInt(charge);

    const sealed =
      this.sealKey !== null && (this.sealAll || options.seal === true);
    const sign = this.signKey !== null && !sealed;
    const message = Buffer.concat([
      pack(
        ["raw", PLAIN],
        ["u16", HEADER],
        // SMB 2.1 without large reads keeps this at zero.
        ["u16", this.serverCapabilities & LARGE_MTU ? charge : 0],
        ["u32", 0],
        ["u16", command],
        ["u16", Math.max(charge, CREDITS - this.credits - this.inFlight + 1)],
        ["u32", sign ? Flag.signed : 0],
        ["u32", 0],
        ["u64", id],
        ["u32", 0],
        ["u32", options.treeId ?? 0],
        ["u64", this.sessionId],
        ["zero", 16],
      ),
      body,
      ...(options.file ? [options.file] : []),
    ]);
    if (sign) this.signature(message).copy(message, 48);
    onSent?.(message);
    const wire = sealed ? this.sealMessage(message) : message;
    const length = Buffer.alloc(4);
    length.writeUInt32BE(wire.length);

    return new Promise<Reply>((resolve, reject) => {
      this.waiting.set(id, {
        command,
        sealed,
        resolve: (reply) => {
          this.inFlight -= charge;
          resolve(reply);
        },
        reject,
      });
      if (this.waiting.size === 1) this.idleSince = Date.now();
      this.socket.cork();
      this.socket.write(length);
      this.socket.write(wire);
      this.socket.uncork();
    });
  }

  private takeCredits(charge: number): Promise<void> | void {
    if (this.creditQueue.length === 0 && this.credits >= charge) {
      this.spend(charge);
      return;
    }
    // The server gives credits back with its answers, so with none on the
    // way this would wait forever.
    if (this.inFlight === 0) throw badAnswer();
    return new Promise((go) => this.creditQueue.push({ charge, go }));
  }

  private spend(charge: number): void {
    this.credits -= charge;
    this.inFlight += charge;
  }

  private giveCredits(count: number): void {
    this.credits = Math.min(MAX_CREDITS, this.credits + count);
    for (;;) {
      const next = this.creditQueue[0];
      if (!next || next.charge > this.credits) break;
      this.creditQueue.shift();
      this.spend(next.charge);
      next.go();
    }
    if (this.creditQueue.length > 0 && this.inFlight === 0) {
      throw badAnswer();
    }
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    clearInterval(this.watchdog);
    this.socket.destroy();
    this.frame = null;
    for (const entry of this.waiting.values()) entry.reject(error);
    this.waiting.clear();
    // They see the failure as soon as they run.
    for (const entry of this.creditQueue.splice(0)) entry.go();
  }

  /** Bytes moving in either direction count, so a slow link is not cut off. */
  private checkProgress(timeoutMs: number): void {
    const moved =
      this.socket.bytesRead +
      this.socket.bytesWritten -
      this.socket.writableLength;
    if (moved !== this.progress || this.waiting.size === 0) {
      this.progress = moved;
      this.idleSince = Date.now();
    } else if (Date.now() - this.idleSince >= timeoutMs) {
      this.fail(new RemoteStopError("The SMB server took too long to answer"));
    }
  }

  private receive(chunk: Buffer): void {
    let at = 0;
    while (at < chunk.length && !this.failure) {
      if (!this.frame) {
        const part = chunk.copy(this.header, this.headerBytes, at);
        at += part;
        this.headerBytes += part;
        if (this.headerBytes < 4) return;
        this.headerBytes = 0;
        const length = this.header.readUInt32BE(0);
        if (length < HEADER || length > MAX_FRAME) throw badAnswer();
        this.frame =
          this.spare.length >= length
            ? this.spare.subarray(0, length)
            : Buffer.allocUnsafe(length);
        if (this.frame.buffer === this.spare.buffer) {
          this.spare = Buffer.alloc(0);
        }
        this.frameBytes = 0;
      }
      const part = chunk.copy(this.frame, this.frameBytes, at);
      at += part;
      this.frameBytes += part;
      if (this.frameBytes === this.frame.length) {
        const frame = this.frame;
        this.frame = null;
        this.handleFrame(frame);
      }
    }
  }

  private handleFrame(frame: Buffer): void {
    const sealed = frame.subarray(0, 4).equals(SEALED);
    let data = frame;
    if (sealed) {
      data = this.unsealMessage(frame);
      this.spare = frame;
    }
    // Answers can come glued together.
    for (;;) {
      if (data.length < HEADER || !data.subarray(0, 4).equals(PLAIN)) {
        throw badAnswer();
      }
      const next = data.readUInt32LE(20);
      if (next !== 0 && (next < HEADER || next > data.length)) {
        throw badAnswer();
      }
      this.handleMessage(next ? data.subarray(0, next) : data, sealed);
      if (!next) return;
      data = data.subarray(next);
    }
  }

  private handleMessage(data: Buffer, sealed: boolean): void {
    const status = data.readUInt32LE(8);
    const flags = data.readUInt32LE(16);
    const id = data.readBigUInt64LE(24);
    // A server may say that another client wants our file. We hold no lease.
    if (id === NO_MESSAGE) return;
    const entry = this.waiting.get(id);
    if (!entry || data.readUInt16LE(12) !== entry.command) throw badAnswer();
    if (!(flags & Flag.response)) throw badAnswer();
    if (entry.sealed && !sealed) throw this.tampered();
    const interim = status === Status.pending && (flags & Flag.async) !== 0;
    // Only the note that an answer will take longer comes unsigned.
    if (this.signKey && !sealed && !interim) this.checkSignature(data);

    if (!interim) this.waiting.delete(id);
    const reply = {
      status,
      treeId: data.readUInt32LE(36),
      sessionId: data.readBigUInt64LE(40),
      data,
    };
    if (!interim) entry.resolve(reply);
    this.giveCredits(data.readUInt16LE(14));
  }

  private tampered(): RemoteStopError {
    return new RemoteStopError(
      "An answer from the SMB server was not signed correctly, so the connection was closed",
    );
  }

  /** The signature of a message whose signature field is zero. */
  private signature(message: Buffer): Buffer {
    return this.dialect >= 0x0300
      ? aesCmac(this.signKey!, message)
      : createHmac("sha256", this.signKey!)
          .update(message)
          .digest()
          .subarray(0, 16);
  }

  private checkSignature(data: Buffer): void {
    if (!(data.readUInt32LE(16) & Flag.signed)) throw this.tampered();
    const given = Buffer.from(data.subarray(48, 64));
    data.fill(0, 48, 64);
    if (!timingSafeEqual(this.signature(data), given)) throw this.tampered();
  }

  private sealMessage(message: Buffer): Buffer {
    const nonce = Buffer.alloc(16);
    nonce.writeBigUInt64LE(++this.nonce);
    const aad = pack(
      ["raw", nonce],
      ["u32", message.length],
      ["u16", 0],
      ["u16", 1],
      ["u64", this.sessionId],
    );
    const { data, tag } = seal(
      this.cipher,
      this.sealKey!,
      nonce.subarray(0, nonceBytes(this.cipher)),
      aad,
      message,
    );
    return Buffer.concat([SEALED, tag, aad, data]);
  }

  private unsealMessage(frame: Buffer): Buffer {
    const start = 52;
    if (!this.unsealKey || frame.length < start + HEADER) throw badAnswer();
    if (
      frame.readUInt32LE(36) !== frame.length - start ||
      frame.readBigUInt64LE(44) !== this.sessionId
    ) {
      throw badAnswer();
    }
    const plain = unseal(
      this.cipher,
      this.unsealKey,
      frame.subarray(20, 20 + nonceBytes(this.cipher)),
      frame.subarray(20, start),
      frame.subarray(start),
      frame.subarray(4, 20),
    );
    if (!plain) throw this.tampered();
    return plain;
  }

  private async negotiate(): Promise<void> {
    const contextsAt = Math.ceil((HEADER + 36 + DIALECTS.length * 2) / 8) * 8;
    const preauth = pack(
      ["u16", 1],
      ["u16", 32],
      ["u16", 1],
      ["raw", randomBytes(32)],
    );
    const ciphers = pack(
      ["u16", CIPHERS.length],
      ...CIPHERS.map((id): ["u16", number] => ["u16", id]),
    );
    const body = pack(
      ["u16", 36],
      ["u16", DIALECTS.length],
      ["u16", SIGNING],
      ["u16", 0],
      ["u32", LARGE_MTU | ENCRYPTION],
      ["raw", this.clientId],
      ["u32", contextsAt],
      ["u16", 2],
      ["u16", 0],
      ...DIALECTS.map((id): ["u16", number] => ["u16", id]),
      ["zero", contextsAt - HEADER - 36 - DIALECTS.length * 2],
      ["u16", 1],
      ["u16", preauth.length],
      ["u32", 0],
      ["raw", preauth],
      ["zero", (8 - (preauth.length % 8)) % 8],
      ["u16", 2],
      ["u16", ciphers.length],
      ["u32", 0],
      ["raw", ciphers],
    );
    let sent: Buffer = Buffer.alloc(0);
    const reply = await this.send(Command.negotiate, body, {}, (message) => {
      sent = message;
    });
    if (reply.status !== Status.success) {
      throw new RemoteStopError(
        "The server speaks no SMB version from 2.1 to 3.1.1",
      );
    }
    this.greeting = sha512(sha512(Buffer.alloc(64), sent), reply.data);
    const read = new Reader(reply.data, HEADER);
    read.skip(2);
    this.serverSecurity = read.u16();
    const dialect = read.u16();
    const contexts = read.u16();
    this.serverId = Buffer.from(read.bytes(16));
    this.serverCapabilities = read.u32();
    read.skip(4);
    this.maxRead = read.u32();
    this.maxWrite = read.u32();
    if (
      !DIALECTS.includes(dialect) ||
      this.maxRead < 4096 ||
      this.maxWrite < 4096
    ) {
      throw badAnswer();
    }
    this.dialect = dialect;
    if (dialect === 0x0311) {
      this.readContexts(reply.data, read.skip(20).u32(), contexts);
    } else if (dialect >= 0x0300 && this.serverCapabilities & ENCRYPTION) {
      this.cipher = Cipher.aes128Ccm;
    }
  }

  private readContexts(data: Buffer, offset: number, count: number): void {
    let at = offset;
    for (let i = 0; i < Math.min(count, 16); i++) {
      const read = new Reader(data, at);
      const type = read.u16();
      const length = read.u16();
      const value = new Reader(read.skip(4).bytes(length));
      if (type === 2) {
        const chosen = value.skip(2).u16();
        if (chosen !== 0 && !CIPHERS.includes(chosen as 1)) throw badAnswer();
        this.cipher = chosen;
      }
      at += Math.ceil((8 + length) / 8) * 8;
    }
  }

  private async logIn(): Promise<void> {
    const { login } = this.options;
    try {
      await this.setUpSession(login);
    } catch (error) {
      // Some servers let the guest in by name but not without one.
      const refused =
        error instanceof SmbStatusError &&
        (error.status === Status.logonFailure ||
          error.status === Status.accessDenied ||
          // What Windows says to an empty name.
          error.status === Status.invalidParameter);
      if (login.username || !refused) throw error;
      this.sessionId = 0n;
      await this.setUpSession({ ...login, username: "Guest" });
    }
    if (this.signKey && this.dialect < 0x0311) await this.checkNegotiation();
  }

  private async setUpSession(login: NtlmLogin): Promise<void> {
    let hash = this.greeting;
    const step = async (token: Buffer) => {
      const reply = await this.send(
        Command.sessionSetup,
        pack(
          ["u16", 25],
          ["u8", 0],
          ["u8", SIGNING],
          ["u32", 0],
          ["u32", 0],
          ["u16", HEADER + 24],
          ["u16", token.length],
          ["u64", 0],
          ["raw", token],
        ),
        {},
        (message) => {
          hash = sha512(hash, message);
        },
      );
      return reply;
    };
    const hello = negotiateToken();
    const first = await step(hello.token);
    if (first.status !== Status.moreProcessing) {
      throw new SmbStatusError(first.status, "log in");
    }
    hash = sha512(hash, first.data);
    this.sessionId = first.sessionId;
    const read = new Reader(first.data, HEADER + 4);
    const token = sliceAt(first.data, read.u16(), read.u16());
    const answer = authenticateToken(login, hello.raw, token);
    const second = await step(answer.token);
    if (second.status !== Status.success) {
      throw new SmbStatusError(second.status, "log in");
    }

    const flags = new Reader(second.data, HEADER + 2).u16();
    const guest = (flags & 0x3) !== 0 || !login.username;
    // A guest has no password, so no key to sign or encrypt with.
    if (guest) return;
    this.useKeys(answer.sessionKey, hash);
    this.checkSignature(second.data);
    if (flags & 0x4 && !this.sealKey) throw badAnswer();
    this.sealAll =
      this.sealKey !== null && ((flags & 0x4) !== 0 || isGcm(this.cipher));
  }

  private useKeys(sessionKey: Buffer, hash: Buffer): void {
    const latest = this.dialect === 0x0311;
    if (this.dialect < 0x0300) {
      this.signKey = sessionKey;
      return;
    }
    this.signKey = latest
      ? deriveKey(sessionKey, "SMBSigningKey", hash, 16)
      : deriveKey(sessionKey, "SMB2AESCMAC", "SmbSign", 16);
    if (!this.cipher) return;
    const bytes = cipherKeyBytes(this.cipher);
    this.sealKey = latest
      ? deriveKey(sessionKey, "SMBC2SCipherKey", hash, bytes)
      : deriveKey(sessionKey, "SMB2AESCCM", "ServerIn ", bytes);
    this.unsealKey = latest
      ? deriveKey(sessionKey, "SMBS2CCipherKey", hash, bytes)
      : deriveKey(sessionKey, "SMB2AESCCM", "ServerOut", bytes);
  }

  /**
   * Before 3.1.1 the first messages are not protected, so ask again under the
   * signature. A different answer means someone changed it on the way.
   */
  private async checkNegotiation(): Promise<void> {
    let tree;
    try {
      tree = await this.connectTree("IPC$");
    } catch (error) {
      if (error instanceof SmbStatusError) return;
      throw error;
    }
    const input = pack(
      ["u32", LARGE_MTU | ENCRYPTION],
      ["raw", this.clientId],
      ["u16", SIGNING],
      ["u16", DIALECTS.length],
      ...DIALECTS.map((id): ["u16", number] => ["u16", id]),
    );
    const reply = await this.send(
      Command.ioctl,
      ioctlBody(VALIDATE_NEGOTIATE, NO_FILE, input, 24),
      { treeId: tree.id, seal: tree.seal },
    );
    // Servers that only know 2.1 refuse this, and that refusal is signed.
    if (reply.status !== Status.success) return;
    const read = new Reader(ioctlOutput(reply.data));
    if (
      read.u32() !== this.serverCapabilities ||
      !read.bytes(16).equals(this.serverId) ||
      read.u16() !== this.serverSecurity ||
      read.u16() !== this.dialect
    ) {
      throw this.tampered();
    }
  }

  async connectTree(share: string): Promise<{ id: number; seal: boolean }> {
    const { host } = this.options;
    // A share path has no room for an IPv6 address, so use its Windows form.
    const server = host.includes(":")
      ? `${host.replace(/:/g, "-").replace(/%.*$/, "")}.ipv6-literal.net`
      : host;
    const path = Buffer.from(`\\\\${server}\\${share}`, "utf16le");
    const reply = await this.request(
      Command.treeConnect,
      pack(
        ["u16", 9],
        ["u16", 0],
        ["u16", HEADER + 8],
        ["u16", path.length],
        ["raw", path],
      ),
      "open the share",
    );
    const read = new Reader(reply.data, HEADER + 4);
    const wantsSeal = (read.u32() & 0x8000) !== 0;
    if (wantsSeal && !this.sealKey) {
      throw new RemoteStopError(
        "The share requires encryption, which this login or server cannot do",
      );
    }
    return { id: reply.treeId, seal: wantsSeal };
  }
}

/** Stands for no file in a control request. */
const NO_FILE = Buffer.alloc(16, 0xff);

export function ioctlBody(
  code: number,
  fileId: Buffer,
  input: Buffer,
  maxOutput: number,
): Buffer {
  return pack(
    ["u16", 57],
    ["u16", 0],
    ["u32", code],
    ["raw", fileId],
    ["u32", HEADER + 56],
    ["u32", input.length],
    ["u32", 0],
    ["u32", 0],
    ["u32", 0],
    ["u32", maxOutput],
    ["u32", 1],
    ["u32", 0],
    ["raw", input],
  );
}

export function ioctlOutput(data: Buffer): Buffer {
  const read = new Reader(data, HEADER + 32);
  return sliceAt(data, read.u32(), read.u32());
}
