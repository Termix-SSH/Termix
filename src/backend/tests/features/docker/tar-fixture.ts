import { Header } from "tar";

export interface FixtureEntry {
  path: string;
  type?: "File" | "Directory" | "SymbolicLink" | "Link" | "CharacterDevice";
  body?: string;
  linkpath?: string;
  mode?: number;
  uid?: number;
  gid?: number;
}

/** A tar archive with exactly these names, however hostile. */
export function tarOf(entries: FixtureEntry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.body ?? "");
    const header = Buffer.alloc(512);
    new Header({
      path: entry.path,
      type: entry.type ?? "File",
      size: body.length,
      mode: entry.mode ?? 0o644,
      uid: entry.uid ?? 0,
      gid: entry.gid ?? 0,
      uname: "",
      gname: "",
      linkpath: entry.linkpath,
      mtime: new Date(1_700_000_000_000),
    }).encode(header);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}
