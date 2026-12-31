import { randomBytes } from "node:crypto";

const PART_SUFFIX = ".termix-part";

export function isPartName(name: string): boolean {
  return name.startsWith(".") && name.endsWith(PART_SUFFIX);
}

/** Most file systems allow 255 bytes per name, so long names are cut. */
export function partPathFor(target: string, id?: string): string {
  const cut = target.lastIndexOf("/") + 1;
  if (id) return `${target.slice(0, cut)}.${id}${PART_SUFFIX}`;
  let name = target.slice(cut);
  while (Buffer.byteLength(name) > 200) name = [...name].slice(0, -1).join("");
  return `${target.slice(0, cut)}.${name}.${randomBytes(6).toString("hex")}${PART_SUFFIX}`;
}
