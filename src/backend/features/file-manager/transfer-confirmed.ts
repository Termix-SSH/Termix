// Writes can land out of order (parallel lanes, pipelined chunks), so a
// destination at full size may still have holes. Resume and "done" checks use
// the bytes a copy confirmed in order, kept per transfer and file.
const confirmed = new Map<string, number>();
const segments = new Map<string, Set<number>>();

const key = (transferId: string, destPath: string) =>
  transferId + "\0" + destPath;

export function confirmBytes(
  transferId: string | undefined,
  destPath: string,
  offset: number,
): void {
  if (!transferId) return;
  const k = key(transferId, destPath);
  if (offset > (confirmed.get(k) ?? 0)) confirmed.set(k, offset);
}

export function confirmedBytes(
  transferId: string | undefined,
  destPath: string,
): number {
  return transferId ? (confirmed.get(key(transferId, destPath)) ?? 0) : 0;
}

/** A resume point no further than both the file and the confirmed bytes. */
export function safeResumeOffset(
  transferId: string | undefined,
  destPath: string,
  destSize: number,
): number {
  return Math.min(destSize, confirmedBytes(transferId, destPath));
}

/** Records a finished segment and confirms the unbroken run from the start. */
export function confirmSegment(
  transferId: string | undefined,
  destPath: string,
  segmentIndex: number,
  segmentSize: number,
  fileSize: number,
): void {
  if (!transferId) return;
  const k = key(transferId, destPath);
  const done = segments.get(k) ?? new Set<number>();
  segments.set(k, done);
  done.add(segmentIndex);
  let next = Math.floor(confirmedBytes(transferId, destPath) / segmentSize);
  while (done.has(next)) next += 1;
  confirmBytes(transferId, destPath, Math.min(next * segmentSize, fileSize));
}

export function finishedSegments(
  transferId: string | undefined,
  destPath: string,
): ReadonlySet<number> {
  return (transferId && segments.get(key(transferId, destPath))) || new Set();
}

/** Of a whole transfer, or of one file of it. */
export function forgetConfirmed(
  transferId: string | undefined,
  destPath?: string,
): void {
  if (!transferId) return;
  for (const map of [confirmed, segments]) {
    if (destPath !== undefined) map.delete(key(transferId, destPath));
    else
      for (const k of map.keys())
        if (k.startsWith(key(transferId, ""))) map.delete(k);
  }
}
