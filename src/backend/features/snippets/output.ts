import { maskSecrets } from "./execution.js";

/** What one command keeps of each stream. */
export const MAX_OUTPUT_BYTES = 1024 * 1024;
export const CUT_NOTE = "[Start of output cut]\n";

/** The end of a text, with a note when the rest was left out. */
export function keepTail(text: string, max: number): string {
  return text.length > max ? CUT_NOTE + text.slice(-max) : text;
}

/** The newest output of a stream, so a chatty command can't fill the memory. */
export class OutputTail {
  private chunks: Buffer[] = [];
  private held = 0;
  private dropped = false;
  /** Kept on top, so a secret cut in half is thrown away and not shown. */
  private readonly extra: number;

  constructor(
    private readonly secrets: Record<string, string>,
    private readonly max = MAX_OUTPUT_BYTES,
  ) {
    this.extra = Math.max(
      4,
      // A terminal turns every line break into two bytes.
      ...Object.values(secrets).map(
        (value) => Buffer.byteLength(value) + value.split("\n").length,
      ),
    );
  }

  add(data: Buffer): void {
    this.chunks.push(data);
    this.held += data.length;
    while (this.held - this.chunks[0].length >= this.max + this.extra) {
      this.held -= this.chunks.shift()!.length;
      this.dropped = true;
    }
  }

  /** As text, with the secrets hidden. */
  text(): string {
    const all = Buffer.concat(this.chunks);
    if (!this.dropped && all.length <= this.max) {
      return maskSecrets(all.toString(), this.secrets);
    }
    const end = all.subarray(-(this.max + this.extra)).toString();
    return CUT_NOTE + maskSecrets(end, this.secrets).slice(this.extra);
  }
}
