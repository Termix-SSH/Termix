/**
 * Bytes of ZFS ARC the kernel can give back, which /proc/meminfo counts as used.
 * Same as htop: size above c_min.
 */
export function parseArcReclaimableBytes(text: string): number | null {
  let size: number | null = null;
  let min: number | null = null;
  for (const line of text.split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p.length !== 3 || !/^\d+$/.test(p[2])) continue;
    if (p[0] === "size") size = Number(p[2]);
    else if (p[0] === "c_min") min = Number(p[2]);
  }
  if (size == null) return null;
  return Math.max(0, size - (min ?? 0));
}
