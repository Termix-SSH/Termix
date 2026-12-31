import { encode, Status } from "../protocol.js";

/**
 * To the owner's browser: the rate and channels the remote side wants, or 0
 * and why there is nothing to send. Only sent when a microphone was offered.
 */
const MICROPHONE_OPCODE = "termix-microphone";
/** Someone else is in the session, so the microphone stays off. */
const SHARED = "shared";
/** Base64 of about 24 KB, a quarter of a second of the best sound. */
const MAX_BLOB = 32 * 1024;

export interface MicrophoneFormat {
  rate: number;
  channels: number;
}

/**
 * The owner's microphone on its way to the remote side. Nobody else can open
 * it, and it closes as soon as someone else is in the session.
 */
export class MicrophoneInput {
  private format: MicrophoneFormat | null = null;
  private stream: string | null = null;
  private shared = false;

  constructor(
    private readonly toOwner: (data: string) => void,
    private readonly play: (pcm: Buffer) => void,
  ) {}

  /** The remote side started listening, or stopped. */
  wanted(format: MicrophoneFormat | null): void {
    if (!format && !this.format) return;
    this.format = format;
    this.changed();
  }

  setShared(shared: boolean): void {
    if (this.shared === shared) return;
    this.shared = shared;
    if (this.format) this.changed();
  }

  /** What the owner's page sent. False when it is not about the microphone. */
  instruction(opcode: string, [index, data = ""]: string[]): boolean {
    switch (opcode) {
      case "audio":
        this.open(index, data);
        return true;
      case "blob":
        return this.blob(index, data);
      case "end":
        return this.end(index);
      default:
        return false;
    }
  }

  private open(index: string, mimetype: string): void {
    const allowed = !this.shared && mimetype === this.mimetype;
    if (allowed) this.stream = index;
    this.toOwner(
      allowed
        ? encode("ack", index, "OK", Status.SUCCESS)
        : encode("ack", index, "Not allowed", Status.CLIENT_FORBIDDEN),
    );
  }

  /**
   * Every blob is answered, so the page can drop sound a slow line would only
   * bring too late.
   */
  private blob(index: string, data: string): boolean {
    if (this.stream === null || index !== this.stream) return false;
    if (data.length <= MAX_BLOB) this.play(Buffer.from(data, "base64"));
    this.toOwner(encode("ack", index, "OK", Status.SUCCESS));
    return true;
  }

  private end(index: string): boolean {
    if (this.stream === null || index !== this.stream) return false;
    this.stream = null;
    return true;
  }

  private get mimetype(): string | null {
    const { format } = this;
    return (
      format && `audio/L16;rate=${format.rate},channels=${format.channels}`
    );
  }

  private changed(): void {
    if (this.stream !== null) {
      const index = this.stream;
      this.stream = null;
      this.toOwner(encode("ack", index, "Closed", Status.RESOURCE_CLOSED));
    }
    this.toOwner(
      this.format && !this.shared
        ? encode(MICROPHONE_OPCODE, this.format.rate, this.format.channels)
        : encode(MICROPHONE_OPCODE, 0, 0, this.format ? SHARED : ""),
    );
  }
}
