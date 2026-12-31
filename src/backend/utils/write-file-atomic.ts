import fs from "node:fs";

/** A failed write leaves the old file in place instead of a cut one. */
export async function writeFileAtomic(
  target: string,
  data: Buffer | string,
  mode?: number,
): Promise<void> {
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    const handle = await fs.promises.open(tmp, "w", mode);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.promises.rename(tmp, target);
  } catch (error) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}
