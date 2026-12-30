import { createHash, createHmac, randomBytes } from "node:crypto";
import net, { type AddressInfo, type Socket } from "node:net";
import {
  aesCmac,
  cipherKeyBytes,
  deriveKey,
  hmacMd5,
  md4,
  nonceBytes,
  rc4,
  seal,
  unseal,
} from "../../../features/file-manager/remote-fs/smb/crypto.js";
import {
  Command,
  HEADER,
  pack,
  utf16,
} from "../../../features/file-manager/remote-fs/smb/wire.js";

/** A small SMB server over a Map, enough for the client and hostile tests. */

const SIGNATURE = Buffer.from("NTLMSSP\0", "latin1");
const NOT_FOUND = 0xc0000034;
const TIME = 134_081_568_000_000_000n;

export interface SmbServerOptions {
  dialect?: number;
  /** 0 for none. */
  cipher?: number;
  /** The session asks for encryption. */
  encrypt?: boolean;
  capabilities?: number;
  /** Sends the time, which makes the client sign its login. */
  sendTime?: boolean;
  guest?: boolean;
  /** What a login without a name gets. */
  namelessStatus?: number;
  /** Rows in one listing answer. */
  pageRows?: number;
  /** Changes a finished answer before it is signed. */
  change?: (command: number, message: Buffer) => Buffer;
  /** Takes over the socket for a command. True means it is handled. */
  hijack?: (command: number, socket: Socket) => boolean;
  wrongSignature?: (command: number) => boolean;
  /** Answers the check of the negotiation with other numbers. */
  lieAboutNegotiation?: boolean;
  /** Sends the share list in two pieces. */
  splitShares?: boolean;
  /** Says first that every read will take longer. */
  interim?: boolean;
  /** The status a command on an open file, or making a new one, is refused with. */
  refuse?: (command: number, path: string) => number | undefined;
}

/** null is a folder. Paths use backslashes, the share root is "". */
export type SmbTree = Map<string, Buffer | null>;

const sha512 = (...parts: Buffer[]) =>
  createHash("sha512").update(Buffer.concat(parts)).digest();

export function rpcAnswer(kind: number, flags: number, body: Buffer): Buffer {
  return pack(
    ["u8", 5],
    ["u8", 0],
    ["u8", kind],
    ["u8", flags],
    ["u32", 0x10],
    ["u16", 24 + body.length],
    ["u16", 0],
    ["u32", 1],
    ["zero", 8],
    ["raw", body],
  );
}

export function shareAnswer(shares: Array<[string, number]>): Buffer {
  const text = (value: string) => {
    const raw = utf16(`${value}\0`);
    return pack(
      ["u32", raw.length / 2],
      ["u32", 0],
      ["u32", raw.length / 2],
      ["raw", raw],
      ["zero", (4 - (raw.length % 4)) % 4],
    );
  };
  return pack(
    ["u32", 1],
    ["u32", 1],
    ["u32", 0x20000],
    ["u32", shares.length],
    ["u32", 0x20004],
    ["u32", shares.length],
    ...shares.map(([, kind]): ["raw", Buffer] => [
      "raw",
      pack(["u32", 1], ["u32", kind], ["u32", 2]),
    ]),
    ...shares.flatMap(([name]): Array<["raw", Buffer]> => [
      ["raw", text(name)],
      ["raw", text("a comment")],
    ]),
    ["u32", shares.length],
    ["u32", 0],
    ["u32", 0],
  );
}

export function directoryRows(
  rows: Array<{
    name: string;
    size?: number;
    attributes?: number;
    id?: number;
  }>,
  withIds = false,
): Buffer {
  const start = withIds ? 104 : 94;
  return Buffer.concat(
    rows.map(({ name, size = 0, attributes = 0x80, id = 0 }, i) => {
      const raw = utf16(name);
      const pad = (8 - ((start + raw.length) % 8)) % 8;
      const last = i === rows.length - 1;
      return pack(
        ["u32", last ? 0 : start + raw.length + pad],
        ["u32", 0],
        ["u64", TIME],
        ["u64", TIME],
        ["u64", TIME],
        ["u64", TIME],
        ["u64", size],
        ["u64", size],
        ["u32", attributes],
        ["u32", raw.length],
        ["u32", attributes & 0x400 ? 0xa000000c : 0],
        ["zero", withIds ? 28 : 26],
        ["raw", withIds ? pack(["u64", id]) : Buffer.alloc(0)],
        ["raw", raw],
        ["zero", last ? 0 : pad],
      );
    }),
  );
}

export class SmbServer {
  readonly shares = new Map<string, SmbTree>([
    ["media", new Map([["", null]])],
  ]);
  /** Commands in the order they came, and which were encrypted. */
  readonly seen: Array<{ command: number; sealed: boolean }> = [];
  readonly logins: string[] = [];
  /** Paths on any share that are links. */
  readonly links = new Set<string>();
  /** Links to folders that show as plain ones, like on older Samba servers. */
  readonly hidden = new Map<string, string>();
  private readonly ids = new Map<string, number>();
  /** Access rights by path, kept as they were sent. */
  readonly rights = new Map<string, string>();
  options: SmbServerOptions;
  port = 0;
  private readonly sockets = new Set<Socket>();
  private readonly server = net.createServer((socket) => this.serve(socket));

  constructor(options: SmbServerOptions = {}) {
    this.options = options;
  }

  /** Where a path leads once hidden links are followed. */
  real(path: string): string {
    for (const [link, to] of this.hidden) {
      if (path === link || path.startsWith(`${link}\\`)) {
        return to + path.slice(link.length);
      }
    }
    return path;
  }

  idOf(path: string): number {
    const real = this.real(path);
    if (!this.ids.has(real)) this.ids.set(real, this.ids.size + 1);
    return this.ids.get(real)!;
  }

  get media(): SmbTree {
    return this.shares.get("media")!;
  }

  async listen(): Promise<this> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  async close(): Promise<void> {
    this.drop();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  drop(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.on("error", () => {});
    const session = new Session(this, socket);
    let rest: Buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      rest = Buffer.concat([rest, chunk]);
      while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32BE(0)) {
        const end = 4 + rest.readUInt32BE(0);
        const message = Buffer.from(rest.subarray(4, end));
        rest = rest.subarray(end);
        try {
          session.receive(message);
        } catch {
          socket.destroy();
          return;
        }
      }
    });
  }
}

interface OpenFile {
  tree: SmbTree;
  path: string;
  /** The hidden link it was opened as. */
  link?: string;
  listed: number;
  doomed: boolean;
  pipe: Buffer | null;
}

class Session {
  private hash: Buffer = Buffer.alloc(64);
  private greeting: Buffer = Buffer.alloc(64);
  private readonly id = 0x1122334455n;
  private readonly challenge = randomBytes(8);
  private readonly guid = randomBytes(16);
  private negotiateRaw: Buffer = Buffer.alloc(0);
  private challengeRaw: Buffer = Buffer.alloc(0);
  private signKey: Buffer | null = null;
  private sealKey: Buffer | null = null;
  private unsealKey: Buffer | null = null;
  private nonce = 0n;
  private readonly trees: string[] = [];
  private readonly files = new Map<string, OpenFile>();
  private nextFile = 1n;

  constructor(
    private readonly server: SmbServer,
    private readonly socket: Socket,
  ) {}

  private get options() {
    return this.server.options;
  }
  private get dialect() {
    return this.options.dialect ?? 0x0311;
  }
  private get cipher() {
    return this.options.cipher ?? 0;
  }
  private get capabilities() {
    return (
      this.options.capabilities ??
      0x4 | (this.dialect < 0x0311 && this.cipher ? 0x40 : 0)
    );
  }

  receive(frame: Buffer): void {
    let request = frame;
    const sealed = frame[0] === 0xfd;
    if (sealed) {
      const plain = unseal(
        this.cipher,
        this.unsealKey!,
        frame.subarray(20, 20 + nonceBytes(this.cipher)),
        frame.subarray(20, 52),
        frame.subarray(52),
        frame.subarray(4, 20),
      );
      if (!plain) throw new Error("bad tag");
      request = plain;
    }
    const command = request.readUInt16LE(12);
    this.server.seen.push({ command, sealed });
    if (this.signKey && !sealed) {
      const given = Buffer.from(request.subarray(48, 64));
      const copy = Buffer.from(request);
      copy.fill(0, 48, 64);
      if (!this.sign(copy).equals(given)) throw new Error("bad signature");
    }
    if (this.options.hijack?.(command, this.socket)) return;
    if (command === Command.negotiate) this.hash = Buffer.alloc(64);
    // Every login starts from the hash of the negotiation.
    if (
      command === Command.sessionSetup &&
      request.readBigUInt64LE(40) === 0n
    ) {
      this.hash = this.greeting;
    }
    if (command <= Command.sessionSetup) {
      this.hash = sha512(this.hash, request);
    }
    const [status, body] = this.answer(command, request);
    if (this.options.interim && command === Command.read) {
      this.send(command, request, 0x103, Buffer.alloc(8), sealed, true);
    }
    this.send(command, request, status, body, sealed);
  }

  private sign(message: Buffer): Buffer {
    return this.dialect >= 0x0300
      ? aesCmac(this.signKey!, message)
      : createHmac("sha256", this.signKey!)
          .update(message)
          .digest()
          .subarray(0, 16);
  }

  private send(
    command: number,
    request: Buffer,
    status: number,
    body: Buffer,
    sealed: boolean,
    interim = false,
  ): void {
    const signed = this.signKey !== null && !sealed && !interim;
    let message = pack(
      ["raw", Buffer.from([0xfe, 0x53, 0x4d, 0x42])],
      ["u16", HEADER],
      ["u16", 0],
      ["u32", status],
      ["u16", command],
      ["u16", interim ? 0 : request.readUInt16LE(14)],
      ["u32", 1 | (signed ? 8 : 0) | (interim ? 2 : 0)],
      ["u32", 0],
      ["u64", request.readBigUInt64LE(24)],
      ["u32", 0],
      [
        "u32",
        command === Command.treeConnect
          ? this.trees.length
          : request.readUInt32LE(36),
      ],
      ["u64", command === Command.negotiate ? 0n : this.id],
      ["zero", 16],
      ["raw", body],
    );
    if (this.options.change) message = this.options.change(command, message);
    if (
      command === Command.negotiate ||
      (command === Command.sessionSetup && status !== 0)
    ) {
      this.hash = sha512(this.hash, message);
      if (command === Command.negotiate) this.greeting = this.hash;
    }
    if (signed) {
      const signature = Buffer.from(this.sign(message));
      if (this.options.wrongSignature?.(command)) signature[3] ^= 1;
      signature.copy(message, 48);
    }
    if (sealed) {
      const nonce = Buffer.alloc(16);
      nonce.writeBigUInt64LE(++this.nonce);
      const aad = pack(
        ["raw", nonce],
        ["u32", message.length],
        ["u16", 0],
        ["u16", 1],
        ["u64", this.id],
      );
      const { data, tag } = seal(
        this.cipher,
        this.sealKey!,
        nonce.subarray(0, nonceBytes(this.cipher)),
        aad,
        message,
      );
      if (this.options.wrongSignature?.(command)) tag[3] ^= 1;
      message = Buffer.concat([
        Buffer.from([0xfd, 0x53, 0x4d, 0x42]),
        tag,
        aad,
        data,
      ]);
    }
    const length = Buffer.alloc(4);
    length.writeUInt32BE(message.length);
    this.socket.write(Buffer.concat([length, message]));
  }

  private answer(command: number, request: Buffer): [number, Buffer] {
    const body = request.subarray(HEADER);
    const empty = pack(["u16", 4], ["u16", 0]);
    switch (command) {
      case Command.negotiate:
        return [0, this.negotiate()];
      case Command.sessionSetup:
        return this.logIn(
          request.subarray(
            body.readUInt16LE(12),
            body.readUInt16LE(12) + body.readUInt16LE(14),
          ),
        );
      case Command.treeConnect: {
        const share = body
          .subarray(8)
          .toString("utf16le")
          .split("\\")
          .pop()!
          .toLowerCase();
        if (share !== "ipc$" && !this.server.shares.has(share)) {
          return [0xc00000cc, empty];
        }
        this.trees.push(share);
        return [
          0,
          pack(["u16", 16], ["u8", 1], ["u8", 0], ["u32", 0], ["zero", 8]),
        ];
      }
      case Command.echo:
        return [0, empty];
      case Command.create:
        return this.create(request);
    }
    if (command === Command.ioctl && body.readUInt32LE(4) === 0x00140204) {
      return [0, this.ioctl(body, this.validation())];
    }
    const idAt =
      { 6: 8, 8: 16, 9: 16, 11: 8, 14: 8, 16: 24, 17: 16 }[command] ?? 8;
    const key = body.subarray(idAt, idAt + 16).toString("hex");
    const file = this.files.get(key);
    if (!file) return [0xc0000128, empty];
    const refused = this.options.refuse?.(command, file.path);
    if (refused) return [refused, empty];
    switch (command) {
      case Command.close:
        this.files.delete(key);
        if (file.doomed && !this.server.hidden.delete(file.link ?? "")) {
          file.tree.delete(file.path);
        }
        return [0, pack(["u16", 60], ["zero", 58])];
      case Command.read: {
        const length = body.readUInt32LE(4);
        const at = Number(body.readBigUInt64LE(8));
        const all = file.pipe ?? file.tree.get(file.path)!;
        const data = all.subarray(at, at + length);
        if (data.length === 0) return [0xc0000011, empty];
        return [
          0,
          pack(
            ["u16", 17],
            ["u8", HEADER + 16],
            ["u8", 0],
            ["u32", data.length],
            ["zero", 8],
            ["raw", data],
          ),
        ];
      }
      case Command.write: {
        const at = Number(body.readBigUInt64LE(8));
        const data = body.subarray(48, 48 + body.readUInt32LE(4));
        const old = file.tree.get(file.path)!;
        const next = Buffer.alloc(Math.max(old.length, at + data.length));
        old.copy(next);
        data.copy(next, at);
        file.tree.set(file.path, next);
        return [
          0,
          pack(["u16", 17], ["u16", 0], ["u32", data.length], ["zero", 8]),
        ];
      }
      case Command.ioctl:
        return this.pipe(body, file);
      case Command.queryDirectory:
        return this.list(file, body[2] === 37);
      case Command.queryInfo: {
        const rights = Buffer.from(this.server.rights.get(file.path) ?? "own");
        return [0, directoryAnswer(rights)];
      }
      case Command.setInfo:
        return this.setInfo(body, file);
    }
    return [0xc00000bb, empty];
  }

  private negotiate(): Buffer {
    const contexts =
      this.dialect === 0x0311
        ? pack(
            ["u16", 1],
            ["u16", 38],
            ["u32", 0],
            ["u16", 1],
            ["u16", 32],
            ["u16", 1],
            ["zero", 32],
            ["zero", 2],
            ["u16", 2],
            ["u16", 4],
            ["u32", 0],
            ["u16", 1],
            ["u16", this.cipher],
          )
        : Buffer.alloc(0);
    return pack(
      ["u16", 65],
      ["u16", 1],
      ["u16", this.dialect],
      ["u16", contexts.length ? 2 : 0],
      ["raw", this.guid],
      ["u32", this.capabilities],
      ["u32", 1048576],
      ["u32", 1048576],
      ["u32", 1048576],
      ["u64", TIME],
      ["u64", 0],
      ["u16", HEADER + 64],
      ["u16", 0],
      ["u32", contexts.length ? HEADER + 64 : 0],
      ["raw", contexts],
    );
  }

  private logIn(token: Buffer): [number, Buffer] {
    const raw = token.subarray(token.indexOf(SIGNATURE));
    const reply = (flags: number, data: Buffer) =>
      pack(
        ["u16", 9],
        ["u16", flags],
        ["u16", HEADER + 8],
        ["u16", data.length],
        ["raw", data],
      );
    if (raw.readUInt32LE(8) === 1) {
      this.negotiateRaw = Buffer.from(raw.subarray(0, 40));
      const info = Buffer.concat([
        pack(["u16", 2], ["u16", 6], ["raw", utf16("NAS")]),
        ...(this.options.sendTime === false
          ? []
          : [pack(["u16", 7], ["u16", 8], ["u64", TIME])]),
        Buffer.alloc(4),
      ]);
      this.challengeRaw = pack(
        ["raw", SIGNATURE],
        ["u32", 2],
        ["zero", 8],
        ["u32", 0xe2898215],
        ["raw", this.challenge],
        ["zero", 8],
        ["u16", info.length],
        ["u16", info.length],
        ["u32", 48],
        ["raw", info],
      );
      return [0xc0000016, reply(0, this.challengeRaw)];
    }
    const field = (i: number) => {
      const at = 12 + i * 8;
      const start = raw.readUInt32LE(at + 4);
      return raw.subarray(start, start + raw.readUInt16LE(at));
    };
    const [, nt, domain, user] = [0, 1, 2, 3].map(field);
    const name = user.toString("utf16le");
    this.server.logins.push(name);
    if (this.options.guest) return [0, reply(name ? 1 : 2, Buffer.alloc(0))];
    if (!name) {
      return [
        this.options.namelessStatus ?? 0xc000006d,
        reply(0, Buffer.alloc(0)),
      ];
    }
    const key = hmacMd5(
      md4(utf16("secret")),
      utf16(name.toUpperCase()),
      Buffer.from(domain),
    );
    const proof = hmacMd5(key, this.challenge, nt.subarray(16));
    if (!proof.equals(nt.subarray(0, 16))) {
      return [0xc000006d, reply(0, Buffer.alloc(0))];
    }
    const sessionKey = rc4(hmacMd5(key, proof), Buffer.from(field(5)));
    if (this.options.sendTime !== false) {
      const end = raw.readUInt32LE(56) + raw.readUInt16LE(52);
      const message = Buffer.from(raw.subarray(0, end));
      const mic = Buffer.from(message.subarray(72, 88));
      message.fill(0, 72, 88);
      const wanted = hmacMd5(
        sessionKey,
        this.negotiateRaw,
        this.challengeRaw,
        message,
      );
      if (!wanted.equals(mic)) return [0xc000006d, reply(0, Buffer.alloc(0))];
    }
    this.useKeys(sessionKey);
    return [0, reply(this.options.encrypt ? 4 : 0, Buffer.alloc(0))];
  }

  private useKeys(key: Buffer): void {
    const hash = this.hash;
    const latest = this.dialect === 0x0311;
    const bytes = this.cipher ? cipherKeyBytes(this.cipher) : 16;
    this.signKey =
      this.dialect < 0x0300
        ? key
        : latest
          ? deriveKey(key, "SMBSigningKey", hash, 16)
          : deriveKey(key, "SMB2AESCMAC", "SmbSign", 16);
    this.sealKey = latest
      ? deriveKey(key, "SMBS2CCipherKey", hash, bytes)
      : deriveKey(key, "SMB2AESCCM", "ServerOut", bytes);
    this.unsealKey = latest
      ? deriveKey(key, "SMBC2SCipherKey", hash, bytes)
      : deriveKey(key, "SMB2AESCCM", "ServerIn ", bytes);
  }

  private create(request: Buffer): [number, Buffer] {
    const body = request.subarray(HEADER);
    const at = body.readUInt16LE(44);
    const asked = request
      .subarray(at, at + body.readUInt16LE(46))
      .toString("utf16le");
    const path = this.server.real(asked);
    const disposition = body.readUInt32LE(36);
    const options = body.readUInt32LE(40);
    const share = this.trees[request.readUInt32LE(36) - 1];
    const empty = pack(["u16", 9], ["zero", 6]);
    const tree = this.server.shares.get(share) ?? new Map();
    const pipe = share === "ipc$" ? Buffer.alloc(0) : null;
    if (!pipe) {
      const refused = this.options.refuse?.(Command.create, path);
      if (refused && !tree.has(path)) return [refused, empty];
      if (tree.has(path)) {
        if (disposition === 2) return [0xc0000035, empty];
        if (options & 1 && tree.get(path) !== null) return [0xc0000103, empty];
        if (options & 0x40 && tree.get(path) === null) {
          return [0xc00000ba, empty];
        }
        if (disposition === 5) tree.set(path, Buffer.alloc(0));
      } else if (disposition === 1) return [NOT_FOUND, empty];
      else tree.set(path, options & 1 ? null : Buffer.alloc(0));
    }
    const id = Buffer.alloc(16);
    id.writeBigUInt64LE(this.nextFile++);
    this.files.set(id.toString("hex"), {
      tree,
      path,
      link: path === asked ? undefined : asked,
      listed: 0,
      doomed: false,
      pipe,
    });
    const data = tree.get(path);
    return [
      0,
      pack(
        ["u16", 89],
        ["u16", 0],
        ["u32", 1],
        ["zero", 40],
        ["u64", data?.length ?? 0],
        [
          "u32",
          (data === null ? 0x10 : 0x80) |
            (options & 0x200000 && this.server.links.has(path) ? 0x400 : 0),
        ],
        ["u32", 0],
        ["raw", id],
        ["zero", 8],
      ),
    ];
  }

  private list(file: OpenFile, withIds: boolean): [number, Buffer] {
    const prefix = file.path ? `${file.path}\\` : "";
    const above = file.path.slice(0, Math.max(file.path.lastIndexOf("\\"), 0));
    const links = [...this.server.hidden.keys()].map((path): [string, null] => [
      path,
      null,
    ]);
    const rows = [
      { name: ".", attributes: 0x10, id: this.server.idOf(file.path) },
      { name: "..", attributes: 0x10, id: this.server.idOf(above) },
      ...[...file.tree, ...links]
        .filter(
          ([path]) =>
            path &&
            path.startsWith(prefix) &&
            !path.slice(prefix.length).includes("\\"),
        )
        .map(([path, data]) => ({
          name: path.slice(prefix.length),
          size: data?.length ?? 0,
          attributes: data === null ? 0x10 : 0x80,
          id: this.server.idOf(path),
        })),
    ];
    const page = rows.slice(
      file.listed,
      file.listed + (this.options.pageRows ?? 100),
    );
    file.listed += page.length;
    if (page.length === 0) return [0x80000006, pack(["u16", 9], ["zero", 6])];
    return [0, directoryAnswer(directoryRows(page, withIds))];
  }

  private setInfo(body: Buffer, file: OpenFile): [number, Buffer] {
    const info = body.subarray(32);
    const done = pack(["u16", 2]);
    if (body[2] === 3) {
      this.server.rights.set(file.path, info.toString());
      return [0, done];
    }
    if (body[3] === 13) {
      const inside = [...file.tree.keys()].some((path) =>
        path.startsWith(`${file.path}\\`),
      );
      if (inside) return [0xc0000101, done];
      file.doomed = true;
      return [0, done];
    }
    const to = info
      .subarray(20, 20 + info.readUInt32LE(16))
      .toString("utf16le");
    if (file.tree.has(to)) {
      if (!info[0]) return [0xc0000035, done];
      file.tree.delete(to);
    }
    const rights = this.server.rights.get(file.path);
    if (rights) this.server.rights.set(to, rights);
    for (const [path, data] of [...file.tree]) {
      if (path !== file.path && !path.startsWith(`${file.path}\\`)) continue;
      file.tree.delete(path);
      file.tree.set(to + path.slice(file.path.length), data);
    }
    file.path = to;
    return [0, done];
  }

  private pipe(body: Buffer, file: OpenFile): [number, Buffer] {
    const input = body.subarray(56);
    if (input[2] === 11)
      return [0, this.ioctl(body, rpcAnswer(12, 3, Buffer.alloc(8)))];
    const answer = shareAnswer([
      ...[...this.server.shares.keys()].map((name): [string, number] => [
        name,
        0,
      ]),
      ["C$", 0],
      ["IPC$", 0x80000003],
      ["printer", 1],
    ]);
    if (!this.options.splitShares) {
      return [0, this.ioctl(body, rpcAnswer(2, 3, answer))];
    }
    const first = rpcAnswer(2, 1, answer.subarray(0, 40));
    file.pipe = Buffer.concat([
      first.subarray(30),
      rpcAnswer(2, 2, answer.subarray(40)),
    ]);
    return [0x80000005, this.ioctl(body, first.subarray(0, 30))];
  }

  private validation(): Buffer {
    return pack(
      ["u32", this.capabilities],
      ["raw", this.guid],
      ["u16", 1],
      ["u16", this.options.lieAboutNegotiation ? 0x0311 : this.dialect],
    );
  }

  private ioctl(body: Buffer, output: Buffer): Buffer {
    return pack(
      ["u16", 49],
      ["u16", 0],
      ["u32", body.readUInt32LE(4)],
      ["raw", body.subarray(8, 24)],
      ["u32", 0],
      ["u32", 0],
      ["u32", HEADER + 48],
      ["u32", output.length],
      ["u32", 0],
      ["u32", 0],
      ["raw", output],
    );
  }
}

export function directoryAnswer(rows: Buffer): Buffer {
  return pack(
    ["u16", 9],
    ["u16", HEADER + 8],
    ["u32", rows.length],
    ["raw", rows],
  );
}
