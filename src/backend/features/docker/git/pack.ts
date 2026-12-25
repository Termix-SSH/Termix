import { promisify } from "node:util";
import { inflate, type InputType, type ZlibOptions } from "node:zlib";
import { GitError } from "./host-git.js";

// A small pack can unpack to many gigabytes, and isomorphic-git unpacks in
// memory. So every object is measured here first, with a limit on each.

export const TOO_BIG =
  "The repository is too big to copy through Termix, install git on the host";
const MAX_OBJECT = 50 * 1024 * 1024;
const MAX_UNPACKED = 400 * 1024 * 1024;
const MAX_OBJECTS = 100_000;
const OFS_DELTA = 6;
const REF_DELTA = 7;

const unzip = promisify(inflate) as unknown as (
  data: InputType,
  options: ZlibOptions,
) => Promise<{ buffer: Buffer; engine: { bytesWritten: number } }>;

const tooBig = () => new GitError(TOO_BIG);

/** One of the little endian numbers a delta starts with. */
function deltaNumber(data: Buffer, start: number): [number, number] {
  let value = 0;
  let at = start;
  for (let scale = 1; at < data.length; scale *= 128) {
    const byte = data[at++];
    value += (byte & 127) * scale;
    if (byte < 128) break;
  }
  return [value, at];
}

/** Throws when the pack holds more than Termix will unpack. */
export async function checkPack(
  pack: Buffer,
  maxUnpacked = MAX_UNPACKED,
): Promise<void> {
  if (pack.length < 12) return;
  const objects = pack.readUInt32BE(8);
  if (objects > MAX_OBJECTS) throw tooBig();
  let at = 12;
  let total = 0;
  for (let i = 0; i < objects && at < pack.length; i++) {
    const type = (pack[at] >> 4) & 7;
    while (pack[at++] >= 128);
    if (type === OFS_DELTA) while (pack[at++] >= 128);
    if (type === REF_DELTA) at += 20;
    let data: Buffer;
    try {
      const { buffer, engine } = await unzip(pack.subarray(at), {
        info: true,
        maxOutputLength: MAX_OBJECT,
      });
      data = buffer;
      at += engine.bytesWritten;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") {
        throw tooBig();
      }
      throw new GitError("The repository sent a damaged pack");
    }
    total += data.length;
    if (type === OFS_DELTA || type === REF_DELTA) {
      const [, next] = deltaNumber(data, 0);
      const [size] = deltaNumber(data, next);
      if (size > MAX_OBJECT) throw tooBig();
      total += size;
    }
    if (total > maxUnpacked) throw tooBig();
  }
}
