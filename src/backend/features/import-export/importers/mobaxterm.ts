/**
 * MobaXterm sessions: an exported .mxtsessions file, MobaXterm.ini or a
 * .mobaconf configuration. Sessions sit in [Bookmarks] sections, each with
 * a SubRep folder, one session per line:
 *   name=#109#0%host%22%user%...#MobaFont%...
 * 109 is the icon, which people can change, and 0 the session type. Some
 * lines have a space or "; logout" before the first #.
 */

import {
  folderParts,
  portOf,
  type ConnectionType,
  type ImportFile,
  type ParseOutput,
} from "./types.js";

const TYPES: Record<string, ConnectionType> = {
  "0": "ssh",
  "1": "telnet",
  "4": "rdp",
  "5": "vnc",
  // SFTP
  "7": "ssh",
};

const TYPE_NAMES: Record<string, string> = {
  "2": "Rsh",
  "3": "Xdmcp",
  "6": "FTP",
  "8": "Serial",
  "9": "File",
  "10": "Shell",
  "11": "Browser",
  "12": "Mosh",
  "13": "AWS S3",
  "14": "WSL",
};

/** The settings after the icon number: the type, the host and so on. */
const SESSION = /^[^#]*#\d+#(\d+[^#]*)/;

const KEY_FILE = /\.(ppk|pem|key)$|id_(rsa|ed25519|ecdsa|dsa)/i;

export function looksLikeMobaXterm(text: string): boolean {
  return /^\s*\[Bookmarks(_\d+)?\]/m.test(text);
}

export function parseMobaXterm(files: ImportFile[]): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [] };
  for (const file of files) {
    let inBookmarks = false;
    let folder: string[] = [];
    for (const rawLine of file.content.split(/\r?\n/)) {
      const line = rawLine.trim();
      const section = line.match(/^\[(.+)\]$/);
      if (section) {
        inBookmarks = /^Bookmarks(_\d+)?$/i.test(section[1]);
        folder = [];
        continue;
      }
      if (!inBookmarks || !line.includes("=")) continue;
      const eq = line.indexOf("=");
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1);
      if (/^SubRep$/i.test(key)) {
        folder = folderParts(value, /\\/);
        continue;
      }
      const session = value.match(SESSION);
      if (/^ImgNum$/i.test(key) || !session) continue;

      const fields = session[1].split("%");
      const typeCode = fields[0];
      const type = TYPES[typeCode];
      if (!type) {
        out.skipped.push({
          name: key,
          code: "protocol",
          detail: TYPE_NAMES[typeCode] ?? typeCode,
        });
        continue;
      }
      const host = (fields[1] ?? "").trim();
      if (!host) {
        out.skipped.push({ name: key, code: "noHost" });
        continue;
      }
      const keyFile =
        type === "ssh" ? fields.find((f) => KEY_FILE.test(f)) : undefined;
      out.hosts.push({
        name: key,
        ip: host,
        port: portOf(fields[2], type),
        username: type === "vnc" ? "" : (fields[3] ?? "").trim(),
        folder,
        tags: [],
        notes: keyFile ? `Key: ${keyFile}` : "",
        connectionType: type,
      });
    }
  }
  return out;
}
