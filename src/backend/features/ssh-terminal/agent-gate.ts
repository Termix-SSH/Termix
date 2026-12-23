import { createHash } from "node:crypto";
import { Duplex } from "node:stream";
import ssh2Pkg, {
  type BaseAgent as BaseAgentType,
  type GetStreamCallback,
  type IdentityCallback,
  type ParsedKey,
  type SignCallback,
  type SigningRequestOptions,
} from "ssh2";
import type { AgentSignRequest } from "../../../types/ssh-terminal/agent-prompts.js";

const { BaseAgent, createAgent } = ssh2Pkg;

/**
 * Stands between a server and the agent forwarded to it. A request to sign
 * waits until `ask` says yes. Everything else goes straight through, and the
 * rest of the session never waits for it.
 */

const FAILURE = Buffer.from([0, 0, 0, 1, 5]);
const IDENTITIES_ANSWER = 12;
const SIGN_REQUEST = 13;
const MAX_FRAME = 256 * 1024;
/** Programs ask one thing at a time; this many waiting is not one. */
const MAX_QUEUED = 64;
const MAX_NAME = 120;

/** False refuses. `signal` ends the question when the server gave up on it. */
export type AskToSign = (
  request: AgentSignRequest,
  signal: AbortSignal,
) => Promise<boolean>;

/** Reads the length prefixed strings SSH messages are made of. */
class Reader {
  private at = 0;
  constructor(private readonly data: Buffer) {}

  take(length: number): Buffer {
    const end = this.at + length;
    if (length < 0 || end > this.data.length) throw new Error("Cut short");
    const part = this.data.subarray(this.at, end);
    this.at = end;
    return part;
  }
  byte(): number {
    return this.take(1)[0];
  }
  uint32(): number {
    return this.take(4).readUInt32BE(0);
  }
  string(): Buffer {
    return this.take(this.uint32());
  }
  get done(): boolean {
    return this.at === this.data.length;
  }
}

export function keyFingerprint(key: Buffer): string {
  const hash = createHash("sha256").update(key).digest("base64");
  return `SHA256:${hash.replace(/=+$/, "")}`;
}

/** Text from the server, safe to show in a prompt. */
function shown(value: Buffer): string {
  const text = value
    .toString("utf8")
    // eslint-disable-next-line no-control-regex
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g,
      "",
    )
    .trim();
  return text.length > MAX_NAME ? `${text.slice(0, MAX_NAME)}...` : text;
}

/** What the signature is for, read from the very bytes that get signed. */
export function signPurpose(data: Buffer): AgentSignRequest["purpose"] {
  try {
    if (data.subarray(0, 6).toString("latin1") === "SSHSIG") {
      const reader = new Reader(data.subarray(6));
      const namespace = shown(reader.string());
      if (namespace) return { kind: "data", namespace };
    }
  } catch {
    // Not that kind.
  }
  try {
    const reader = new Reader(data);
    reader.string(); // session id
    if (reader.byte() !== 50) return { kind: "unknown" };
    const username = shown(reader.string());
    if (reader.string().toString() !== "ssh-connection")
      return { kind: "unknown" };
    const method = reader.string().toString();
    const bound = method === "publickey-hostbound-v00@openssh.com";
    if (!bound && method !== "publickey") return { kind: "unknown" };
    reader.byte();
    reader.string(); // algorithm
    reader.string(); // key
    const hostKey = bound ? keyFingerprint(reader.string()) : undefined;
    if (!reader.done) return { kind: "unknown" };
    return { kind: "login", username, ...(hostKey ? { hostKey } : {}) };
  } catch {
    return { kind: "unknown" };
  }
}

/** Cuts a stream of bytes into whole agent messages, length included. */
class Frames {
  private held: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): Buffer[] {
    this.held = this.held.length ? Buffer.concat([this.held, chunk]) : chunk;
    const frames: Buffer[] = [];
    while (this.held.length >= 4) {
      const length = this.held.readUInt32BE(0);
      if (length < 1 || length > MAX_FRAME)
        throw new Error("Bad agent message");
      if (this.held.length < length + 4) break;
      frames.push(this.held.subarray(0, length + 4));
      this.held = this.held.subarray(length + 4);
    }
    return frames;
  }
}

export class AgentGate extends Duplex {
  private readonly requests = new Frames();
  private readonly replies = new Frames();
  private readonly names = new Map<string, string>();
  private readonly gaveUp = new AbortController();
  private turn: Promise<void> = Promise.resolve();
  private queued = 0;
  private replied: ((frame: Buffer) => void) | null = null;

  constructor(
    private readonly agent: Duplex,
    private readonly ask: AskToSign,
  ) {
    super();
    agent.on("data", (chunk: Buffer) => {
      try {
        for (const frame of this.replies.push(chunk)) this.replied?.(frame);
      } catch (error) {
        this.destroy(error as Error);
      }
    });
    agent.on("error", () => this.destroy());
    agent.on("close", () => this.destroy());
    agent.on("end", () => this.destroy());
    // The server's end of the channel is all that is told about.
    this.on("error", () => {});
  }

  override _read(): void {}

  override _write(
    chunk: Buffer,
    _encoding: string,
    done: (error?: Error | null) => void,
  ): void {
    // Taken in at once, so the end of the channel is seen while a question is
    // open. Handled one at a time, since agents answer in order.
    let frames: Buffer[];
    try {
      frames = this.requests.push(chunk);
    } catch (error) {
      return done(error as Error);
    }
    this.queued += frames.length;
    if (this.queued > MAX_QUEUED) return done(new Error("Too many requests"));
    for (const frame of frames)
      this.turn = this.turn.then(() => this.handle(frame));
    done();
  }

  private async handle(frame: Buffer): Promise<void> {
    this.queued -= 1;
    if (this.destroyed) return;
    const answer = (await this.allowed(frame))
      ? await this.pass(frame)
      : FAILURE;
    if (answer && !this.destroyed) this.push(answer);
  }

  override _final(done: () => void): void {
    this.push(null);
    done();
    this.destroy();
  }

  override _destroy(
    error: Error | null,
    done: (error?: Error | null) => void,
  ): void {
    this.gaveUp.abort();
    this.replied?.(Buffer.alloc(0));
    this.agent.destroy();
    done(error);
  }

  private async pass(frame: Buffer): Promise<Buffer | null> {
    if (this.destroyed) return null;
    const answer = await new Promise<Buffer>((resolve) => {
      this.replied = resolve;
      this.agent.write(frame);
    });
    this.replied = null;
    if (answer.length === 0) return null;
    if (answer[4] === IDENTITIES_ANSWER) this.learnNames(answer.subarray(5));
    return answer;
  }

  private learnNames(body: Buffer): void {
    try {
      const reader = new Reader(body);
      for (let left = reader.uint32(); left > 0; left -= 1) {
        const print = keyFingerprint(reader.string());
        this.names.set(print, shown(reader.string()));
      }
    } catch {
      // The names only help the person reading the prompt.
    }
  }

  private async allowed(frame: Buffer): Promise<boolean> {
    if (frame[4] !== SIGN_REQUEST) return true;
    let request: AgentSignRequest;
    try {
      const reader = new Reader(frame.subarray(5));
      const fingerprint = keyFingerprint(reader.string());
      request = {
        fingerprint,
        keyName: this.names.get(fingerprint) || null,
        purpose: signPurpose(reader.string()),
      };
    } catch {
      return false;
    }
    try {
      return await this.ask(request, this.gaveUp.signal);
    } catch {
      return false;
    }
  }
}

/**
 * Any agent, with the gate on what a server gets of it. Termix's own login
 * uses getIdentities and sign, which never ask.
 */
export class AskingAgent extends BaseAgent {
  private readonly inner: BaseAgentType;

  constructor(
    inner: BaseAgentType | string,
    private readonly ask: AskToSign,
  ) {
    super();
    this.inner = typeof inner === "string" ? createAgent(inner) : inner;
  }

  getIdentities(cb: IdentityCallback<ParsedKey>): void {
    this.inner.getIdentities(cb as never);
  }

  sign(
    key: ParsedKey | Buffer | string,
    data: Buffer,
    options: SigningRequestOptions | SignCallback,
    cb?: SignCallback,
  ): void {
    if (typeof options === "function") this.inner.sign(key, data, options);
    else this.inner.sign(key, data, options, cb);
  }

  getStream(cb: GetStreamCallback): void {
    const { inner } = this;
    if (typeof inner.getStream !== "function") {
      cb(new Error("The agent can't be forwarded"));
      return;
    }
    inner.getStream((error, stream) => {
      if (error || !stream) return cb(error ?? new Error("No agent"));
      cb(null, new AgentGate(stream as unknown as Duplex, this.ask));
    });
  }
}
