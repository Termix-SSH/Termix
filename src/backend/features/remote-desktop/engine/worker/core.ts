import fs from "node:fs";
import path from "node:path";
import { encode, Status } from "../protocol.js";
import type { EngineConfig, LogLevel, Port, ToWorker } from "../messages.js";
import { Output } from "./output.js";
import {
  bytesSource,
  openFileSource,
  OutgoingFiles,
  type FileSource,
} from "./outgoing.js";
import { GATEWAY_QUESTION } from "./rdp/gateway/settings.js";
import { Display } from "./display.js";
import { DriveFolder, STREAM_INDEX_MIMETYPE } from "./filesystem.js";
import type { GatewayQuestion } from "./rdp/gateway/certificate.js";
import {
  REFRESH_ARGUMENT,
  type RemoteClient,
  type RemoteHost,
} from "./remote.js";
import { MicrophoneInput, type MicrophoneFormat } from "./microphone.js";
import { Settings } from "./settings.js";
import type { Wasm } from "./wasm.js";
import { MEMORY_MESSAGE } from "./memory.js";
import {
  CLIPBOARD_OBJECT,
  ClipboardTransfers,
  DATA_ARGUMENT,
  OFFER_ARGUMENT,
  PAGE_ARGUMENT,
  PICTURE_LIMIT,
  SESSION_OPCODE,
} from "./clipboard-transfers.js";
import { normalizeLineEndings } from "./line-endings.js";

export type ClientFactory = (host: RemoteHost) => RemoteClient;

interface InboundStream {
  user: string;
  kind: "clipboard" | "upload" | "argv";
  name?: string;
  chunks: Buffer[];
  size: number;
  /** Bytes past this are dropped. */
  limit: number;
  mimetype?: string;
  fd?: number;
  file?: string;
}

function fileSource(full: string): FileSource {
  const fd = fs.openSync(full, "r");
  return openFileSource(fd, fs.fstatSync(fd).size);
}

const FILESYSTEM_OBJECT = 1;
const BLOB_SIZE = 6048;
const CLIPBOARD_LIMIT = 256 * 1024;
/** Text the remote side copies goes to the page in one piece. */
const REMOTE_TEXT_LIMIT = 16 * 1024 * 1024;
const PICTURE = "image/png";
/** How long a picture may take to come here from the owner's browser. */
const SCREEN_WAIT_MS = 5000;
/** The owner's browser gets the picture back this long after the last need. */
const HAND_BACK_MS = 3000;

/**
 * One remote desktop session inside its worker: the client for the
 * protocol, the display, and the streams every user opens.
 */
export class EngineCore implements RemoteHost {
  readonly out: Output;
  readonly display: Display;
  settings = new Settings({});
  drive: DriveFolder | null = null;
  transfers: ClipboardTransfers | null = null;
  private client: RemoteClient | null = null;
  private owner: string | null = null;
  private readonly users = new Map<string, { readOnly: boolean }>();
  private readonly inbound = new Map<string, InboundStream>();
  private readonly sending: OutgoingFiles;
  private readonly mic = new MicrophoneInput(
    (data) => this.toOwner(data),
    (pcm) => this.client?.microphone?.(pcm),
  );
  private audioStream: { index: number; mimetype: string } | null = null;
  private audioBytes = 0;
  private audioLoggedAt = 0;
  private isReady = false;
  private finished = false;
  private disableCopy = false;
  private disablePaste = false;
  private recording = false;
  /** Set while a screen was asked for that is not drawn here yet. */
  private screenWait: NodeJS.Timeout | null = null;
  private handBack: NodeJS.Timeout | null = null;

  constructor(
    private readonly port: Port,
    readonly wasm: Wasm,
    private readonly factories: Record<string, ClientFactory>,
  ) {
    this.out = new Output(port);
    this.sending = new OutgoingFiles(this.out);
    this.display = new Display(this.out, {
      rgbaPng: (rgba, w, h) => wasm.encode_rgba_png(rgba, w, h),
    });
  }

  handle(message: ToWorker): void {
    try {
      switch (message.t) {
        case "start":
          this.start(message.config);
          break;
        case "join":
          this.join(message.user, message.owner, message.readOnly);
          break;
        case "leave":
          this.leave(message.user);
          break;
        case "snapshot":
          if (this.isReady && this.client?.drawsHere?.() === false) {
            this.screenWait ??= setTimeout(
              () => this.sendScreen(),
              SCREEN_WAIT_MS,
            );
            this.choosePicture();
          } else {
            this.sendScreen();
          }
          break;
        case "recording":
          this.recording = message.on;
          this.choosePicture();
          break;
        case "refresh":
          this.client?.argument?.(REFRESH_ARGUMENT, "");
          break;
        case "input":
          if (!this.fromMicrophone(message)) {
            this.input(message.user, message.opcode, message.args);
          }
          break;
        case "stop":
          this.stop();
          break;
      }
    } catch (error) {
      if (error instanceof Error && error.name === "RuntimeError") {
        this.crashed(error);
        return;
      }
      this.log("error", "Remote desktop engine error", {
        error: error instanceof Error ? error.message : String(error),
      });
      if (message.t === "start") {
        this.fail(
          error instanceof Error ? error.message : String(error),
          Status.SERVER_ERROR,
        );
      }
    }
  }

  private sendScreen(): void {
    if (this.screenWait) clearTimeout(this.screenWait);
    this.screenWait = null;
    this.out.flush();
    this.port.post({
      t: "snapshot",
      data: this.isReady
        ? this.display.snapshot() +
          this.audioInstruction() +
          (this.client?.joined?.() ?? "")
        : "",
    });
    this.choosePicture();
  }

  /** Says who draws. Not back to the browser at once, a recording may follow. */
  private choosePicture(): void {
    if (this.handBack) clearTimeout(this.handBack);
    this.handBack = null;
    if (!this.client?.drawHere) return;
    if (this.recording || this.users.size > 1 || this.screenWait) {
      this.client.drawHere(true);
      return;
    }
    this.handBack = setTimeout(
      () => this.client?.drawHere?.(false),
      HAND_BACK_MS,
    );
  }

  /** Something no client caught, or the module aborted: nothing can go on. */
  crashed(error: unknown): void {
    this.log("error", "Remote desktop engine stopped", {
      error: error instanceof Error ? error.message : String(error),
    });
    this.fail("The remote desktop engine stopped", Status.SERVER_ERROR);
  }

  private start(config: EngineConfig): void {
    this.settings = new Settings(config.settings);
    this.disableCopy = this.settings.bool("disable-copy");
    this.disablePaste = this.settings.bool("disable-paste");
    this.display.lossless = this.settings.bool("force-lossless");
    if (config.drivePath) {
      try {
        this.drive = new DriveFolder(config.drivePath);
      } catch (error) {
        this.log("warn", "Could not open the RDP drive folder", {
          path: config.drivePath,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const factory = this.factories[config.protocol];
    if (!factory) {
      this.fail(`Unsupported protocol ${config.protocol}`, Status.UNSUPPORTED);
      return;
    }
    this.client = factory(this);
    if (this.client.clipboardPeer) {
      this.transfers = new ClipboardTransfers(
        this.out,
        this.sending,
        this.settings,
        this.client.clipboardPeer,
        (level, message, meta) => this.log(level, message, meta),
      );
    }
    if (this.recording) this.client.drawHere?.(true);
    this.client.start();
  }

  private join(user: string, owner: boolean, readOnly: boolean): void {
    this.users.set(user, { readOnly });
    // Only the owner's browser sets the pace, a slow viewer can't hold it back.
    if (owner) this.display.addUser(user);
    if (this.audioStream) this.out.to(user, this.audioInstruction());
    if (owner) this.owner = user;
    this.mic.setShared(this.users.size > 1);
    this.choosePicture();
    if (this.isReady && !owner) {
      this.out.to(
        user,
        this.display.snapshot() + (this.client?.joined?.() ?? ""),
      );
    }
    if (this.isReady && owner) this.welcomeOwner();
  }

  private leave(user: string): void {
    this.users.delete(user);
    this.display.removeUser(user);
    this.mic.setShared(this.users.size > 1);
    this.choosePicture();
    for (const [key, stream] of this.inbound) {
      if (stream.user === user) this.closeInbound(key);
    }
    this.sending.leave(user);
  }

  /** Only the owner has a microphone in the session. */
  private fromMicrophone({
    user,
    opcode,
    args,
  }: {
    user: string;
    opcode: string;
    args: string[];
  }): boolean {
    return user === this.owner && this.mic.instruction(opcode, args);
  }

  private input(user: string, opcode: string, args: string[]): void {
    const client = this.client;
    switch (opcode) {
      case "sync": // plugin-id-ok: Guacamole sync opcode, not the Sync plugin
        this.display.ack(user, Number(args[0]));
        break;
      case "mouse": {
        const [x, y, mask] = args.map(Number);
        client?.mouse(x, y, mask);
        // Other users see the pointer move, as with Guacamole.
        this.out.except(user, "mouse", x, y, mask, Date.now());
        break;
      }
      case "key":
        client?.key(Number(args[0]), args[1] === "1");
        break;
      case "size":
        if (user === this.owner) {
          client?.resize(
            Number(args[0]),
            Number(args[1]),
            // guacamole-common-js sends no dpi; 0 keeps the session's.
            Number(args[2]) || 0,
          );
        }
        break;
      default:
        this.streamInput(user, opcode, args);
    }
  }

  /** Opens, fills and ends the streams of a page. */
  private streamInput(user: string, opcode: string, args: string[]): void {
    switch (opcode) {
      case "clipboard":
        this.openInbound(user, args[0], "clipboard", undefined, args[1]);
        break;
      case "argv":
        if (user === this.owner) {
          this.openInbound(user, args[0], "argv", args[2] ?? "");
        }
        break;
      case "file":
        this.openUpload(user, args[0], args[2] ?? "upload");
        break;
      case "put":
        this.openUpload(user, args[1], args[3] ?? "upload");
        break;
      case "get":
        if (Number(args[0]) === CLIPBOARD_OBJECT) {
          this.transfers?.get(user, args[1] ?? "");
        } else {
          this.get(user, args[1] ?? "/");
        }
        break;
      case "blob":
        this.blob(user, args[0], args[1] ?? "");
        break;
      case "end":
        this.endInbound(user, args[0]);
        break;
      case "ack":
        this.acked(user, Number(args[0]), args[1] ?? "", Number(args[2]));
        break;
      default:
        break;
    }
  }

  private acked(
    user: string,
    stream: number,
    message: string,
    status: number,
  ): void {
    if (this.sending.ack(user, stream, status)) return;
    if (user === this.owner) this.client?.acked?.(stream, message, status);
  }

  private stop(): void {
    if (this.screenWait) this.sendScreen();
    if (this.handBack) clearTimeout(this.handBack);
    this.handBack = null;
    try {
      this.client?.stop();
    } catch {
      // The module may have aborted; the worker exits after this anyway.
    }
    this.client = null;
    this.transfers?.close();
    this.display.stop();
    for (const key of [...this.inbound.keys()]) this.closeInbound(key);
    this.sending.close();
  }

  // RemoteHost

  log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    this.port.post({ t: "log", level, message, meta });
  }

  ready(): void {
    if (this.isReady || this.finished) return;
    this.isReady = true;
    this.port.post({ t: "ready" });
    for (const [user] of this.users) {
      if (user !== this.owner) {
        this.out.to(
          user,
          this.display.snapshot() + (this.client?.joined?.() ?? ""),
        );
      }
    }
    this.welcomeOwner();
  }

  /** What only the owner's page gets: the drive and what the session can do. */
  private welcomeOwner(): void {
    if (!this.owner) return;
    if (this.drive) this.out.to(this.owner, this.filesystemInstruction());
    if (this.users.get(this.owner)?.readOnly) return;
    const monitors = this.client?.maxMonitors ?? 1;
    if (monitors > 1 || this.transfers) {
      this.out.to(
        this.owner,
        encode(
          SESSION_OPCODE,
          JSON.stringify({
            monitors,
            clipboard: this.transfers?.allowed ?? null,
          }),
        ),
      );
    }
  }

  fail(message: string, status: number): void {
    if (this.finished) return;
    this.finished = true;
    this.out.flush();
    // Running out shows up as any error a client happens to catch.
    if (this.wasm.out_of_memory()) {
      this.port.post({
        t: "error",
        message: MEMORY_MESSAGE,
        status: Status.SERVER_ERROR,
      });
    } else {
      this.port.post({ t: "error", message, status });
    }
    this.stop();
  }

  closed(): void {
    if (this.finished) return;
    this.finished = true;
    this.out.flush();
    this.port.post({ t: "closed" });
    this.stop();
  }

  ask(question: GatewayQuestion): void {
    if (!this.owner) return;
    this.out.to(this.owner, encode(GATEWAY_QUESTION, JSON.stringify(question)));
  }

  clipboard(text: string): void {
    if (this.disableCopy || !this.owner) return;
    text = normalizeLineEndings(
      text,
      this.settings?.get("normalize-clipboard") ?? "",
    );
    // To the owner alone, so it stays out of recordings and away from viewers:
    // it can hold passwords.
    const bytes = Buffer.from(text, "utf8");
    if (bytes.length > REMOTE_TEXT_LIMIT) {
      this.log("info", "The copied text is too large to send", {
        bytes: bytes.length,
      });
      return;
    }
    const stream = this.out.openStream();
    let data = encode("clipboard", stream, "text/plain");
    for (let at = 0; at < bytes.length; at += BLOB_SIZE) {
      const blob = bytes.subarray(at, at + BLOB_SIZE);
      data += encode("blob", stream, blob.toString("base64"));
    }
    data += encode("end", stream);
    this.out.to(this.owner, data);
    this.out.closeStream(stream);
  }

  sendFile(name: string, mimetype: string, source: FileSource): void {
    if (!this.owner) {
      source.close?.();
      return;
    }
    const stream = this.out.openStream();
    this.out.to(this.owner, encode("file", stream, mimetype, name));
    this.sending.begin(this.owner, stream, source);
  }

  private audioInstruction(): string {
    const stream = this.audioStream;
    return stream ? encode("audio", stream.index, stream.mimetype) : "";
  }

  audio(rate: number, channels: number, pcm: Uint8Array): void {
    const mimetype = `audio/L16;rate=${rate},channels=${channels}`;
    if (this.audioStream?.mimetype !== mimetype) {
      if (this.audioStream) {
        this.out.send("end", this.audioStream.index);
        this.out.closeStream(this.audioStream.index);
      }
      this.audioStream = { index: this.out.openStream(), mimetype };
      this.out.send("audio", this.audioStream.index, mimetype);
    }
    this.out.sound(this.audioStream.index, pcm);
    this.audioBytes += pcm.length;
    const now = Date.now();
    if (now - this.audioLoggedAt >= 10_000) {
      this.audioLoggedAt = now;
      this.log("debug", "rdpsnd audio sent", { bytes: this.audioBytes });
    }
  }

  microphone(format: MicrophoneFormat | null): void {
    this.mic.wanted(format);
  }

  toOwner(data: string): void {
    if (this.owner) this.out.to(this.owner, data);
  }

  drawn(): void {
    if (this.screenWait) this.sendScreen();
  }

  // Streams the clients open

  private key(user: string, index: string): string {
    return `${user}:${index}`;
  }

  private openInbound(
    user: string,
    index: string,
    kind: "clipboard" | "argv",
    name?: string,
    mimetype?: string,
  ): void {
    let limit = CLIPBOARD_LIMIT;
    if (kind === "clipboard" && mimetype === PICTURE) {
      if (user !== this.owner || !this.transfers?.allowed.pictureIn) {
        this.out.to(
          user,
          encode("ack", index, "Not allowed", Status.CLIENT_FORBIDDEN),
        );
        return;
      }
      limit = PICTURE_LIMIT;
      // One picture at a time, the last one is the one that counts.
      for (const [key, stream] of this.inbound) {
        if (stream.mimetype === PICTURE) this.closeInbound(key);
      }
    }
    if (kind === "argv" && name?.startsWith(DATA_ARGUMENT)) {
      limit = this.transfers?.expected(user, name) ?? 0;
    }
    this.inbound.set(this.key(user, index), {
      user,
      kind,
      name,
      mimetype,
      chunks: [],
      size: 0,
      limit,
    });
    this.out.to(user, encode("ack", index, "OK", Status.SUCCESS));
  }

  private openUpload(user: string, index: string, name: string): void {
    const refuse = (message: string, status: number) =>
      this.out.to(user, encode("ack", index, message, status));
    if (!this.drive || this.settings.bool("disable-upload")) {
      refuse("File transfer is not enabled", Status.UNSUPPORTED);
      return;
    }
    const target = this.drive.resolve(name);
    if (!target || this.drive.isDirectory(name)) {
      refuse("Cannot open the file", Status.CLIENT_FORBIDDEN);
      return;
    }
    let fd: number;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fd = fs.openSync(target, "w");
    } catch {
      refuse("Cannot open the file", Status.RESOURCE_NOT_FOUND);
      return;
    }
    this.inbound.set(this.key(user, index), {
      user,
      kind: "upload",
      chunks: [],
      size: 0,
      limit: Infinity,
      fd,
      file: target,
    });
    this.out.to(user, encode("ack", index, "OK", Status.SUCCESS));
  }

  private blob(user: string, index: string, data: string): void {
    const stream = this.inbound.get(this.key(user, index));
    if (!stream) return;
    const bytes = Buffer.from(data, "base64");
    if (stream.kind === "clipboard" || stream.kind === "argv") {
      if (stream.size + bytes.length <= stream.limit) {
        stream.chunks.push(bytes);
        stream.size += bytes.length;
      }
    } else if (stream.fd !== undefined) {
      try {
        fs.writeSync(stream.fd, bytes);
      } catch {
        this.out.to(
          user,
          encode("ack", index, "Write failed", Status.SERVER_ERROR),
        );
        this.closeInbound(this.key(user, index));
        return;
      }
    }
    this.out.to(user, encode("ack", index, "OK", Status.SUCCESS));
  }

  private endInbound(user: string, index: string): void {
    const key = this.key(user, index);
    const stream = this.inbound.get(key);
    if (!stream) return;
    if (stream.kind === "argv") this.argument(stream);
    if (stream.kind === "clipboard" && stream.mimetype === PICTURE) {
      this.transfers?.localPicture(user, Buffer.concat(stream.chunks));
    } else if (stream.kind === "clipboard" && !this.disablePaste) {
      this.client?.clipboard(
        normalizeLineEndings(
          Buffer.concat(stream.chunks).toString("utf8"),
          this.settings?.get("normalize-clipboard") ?? "",
        ),
      );
    }
    this.closeInbound(key, true);
  }

  private argument({ user, name = "", chunks }: InboundStream): void {
    const bytes = Buffer.concat(chunks);
    if (name.startsWith(DATA_ARGUMENT)) {
      this.transfers?.answered(user, name, bytes);
    } else if (name === PAGE_ARGUMENT) {
      this.transfers?.open(user);
    } else if (name === OFFER_ARGUMENT) {
      this.transfers?.offer(user, bytes.toString("utf8"));
    } else {
      this.client?.argument?.(name, bytes.toString("utf8"));
    }
  }

  private closeInbound(key: string, whole = false): void {
    const stream = this.inbound.get(key);
    this.inbound.delete(key);
    if (stream?.fd === undefined || !stream.file) return;
    try {
      fs.closeSync(stream.fd);
      // Half an upload would look like the whole file.
      if (!whole) fs.rmSync(stream.file, { force: true });
    } catch {
      // Already closed.
    }
  }

  // The drive as a Guacamole filesystem object

  private filesystemInstruction(): string {
    const name = this.settings.get("drive-name", "Shared Drive");
    return encode("filesystem", FILESYSTEM_OBJECT, name);
  }

  // Like Guacamole, only the body goes out first. Blobs follow the client's acks,
  // since the browser attaches its reader after it sees the body.
  private get(user: string, name: string): void {
    const drive = this.drive;
    if (!drive || user !== this.owner) return;
    let source: FileSource;
    let mimetype = STREAM_INDEX_MIMETYPE;
    try {
      if (drive.isDirectory(name)) {
        source = bytesSource(Buffer.from(drive.listing(name) ?? "{}", "utf8"));
      } else {
        if (this.settings.bool("disable-download")) return;
        const full = drive.resolve(name);
        source = full ? fileSource(full) : bytesSource(Buffer.alloc(0));
        mimetype = "application/octet-stream";
      }
    } catch {
      return;
    }
    const stream = this.out.openStream();
    this.out.to(
      user,
      encode("body", FILESYSTEM_OBJECT, stream, mimetype, name),
    );
    this.sending.begin(user, stream, source, { wait: true });
  }
}
