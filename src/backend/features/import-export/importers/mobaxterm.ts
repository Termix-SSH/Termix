/**
 * MobaXterm sessions: an exported .mxtsessions file, MobaXterm.ini or a
 * .mobaconf configuration. Sessions sit in [Bookmarks] sections, each with
 * a SubRep folder, one session per line:
 *   name=#109#0%host%22%user%...#MobaFont%...#0#comment#tab color
 * 109 is the icon, which people can change, and 0 the session type. Some
 * lines have a space or "; logout" before the first #. Where each setting
 * sits differs by type, as described for version 26.3 in
 * gist.github.com/Ruzgfpegk/ab597838e4abbe8de30d7224afd062ea. Passwords are
 * kept apart, encrypted, and are not read.
 */

import { soundSettings, type RdpSound } from "../../../../types/rdp-sound.js";
import { gatewaySettings } from "./rdp.js";
import {
  attachKey,
  folderParts,
  jumpHostAdder,
  noteLeft,
  portOf,
  type ConnectionType,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParsedProxy,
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

/** Which "%" setting holds what, by session type. */
interface Layout {
  user?: number;
  key?: number;
  /** Gateway hosts, ports, users and keys, "__PIPE__" between several. */
  gateway?: [number, number, number, number];
  /** Type, host, port and login of a proxy. */
  proxy?: number;
}

const LAYOUTS: Record<string, Layout> = {
  "0": { user: 3, key: 14, gateway: [8, 9, 10, 15], proxy: 19 },
  "1": { user: 3 },
  "4": { user: 3, gateway: [13, 14, 15, 18] },
  "5": { gateway: [5, 6, 7, 8], proxy: 13 },
  "7": { user: 3, key: 9, proxy: 10 },
};

/** The proxy type numbers of SSH and VNC sessions. */
const PROXIES: Record<string, ParsedProxy["type"]> = {
  "1": "socks4",
  "2": "socks5",
  "3": "http",
};

/** SFTP sessions number them their own way. */
const SFTP_PROXIES: Record<string, ParsedProxy["type"]> = {
  "1": "socks4",
  "2": "socks4",
  "3": "socks5",
  "4": "socks5",
  "5": "http",
  "6": "http",
  "7": "http",
  "8": "http",
};

/** The proxy type that reaches the host through an SSH server. */
const SSH_FORWARDING = "6";

const AUDIO: Record<string, RdpSound> = {
  "0": "off",
  "1": "here",
  "2": "server",
};

/** The settings after the icon number: the type, the host and so on. */
const SESSION = /^[^#]*#\d+#(\d+[^#]*)/;

const ESCAPES: Record<string, string> = {
  PTVIRG: ";",
  DBLQUO: '"',
  PIPE: "|",
  PERCENT: "%",
  DIEZE: "#",
};

export function looksLikeMobaXterm(text: string): boolean {
  return /^[ \t]*\[Bookmarks(_\d+)?\]/m.test(text);
}

function unescapeMoba(value: string): string {
  return value.replace(
    /__(PTVIRG|DBLQUO|PIPE|PERCENT|DIEZE)__/g,
    (_, name: string) => ESCAPES[name],
  );
}

/** A setting, with "" for one left to MobaXterm's default. */
function setting(fields: string[], index: number | undefined): string {
  const value = index === undefined ? "" : (fields[index] ?? "").trim();
  return value === "<default>" ? "" : unescapeMoba(value);
}

function keyPath(value: string): string {
  return value.replace(/_CurrentDrive_/g, "C");
}

interface Session {
  host: ParsedHost;
  type: string;
  fields: string[];
}

interface Reader {
  files: ImportFile[];
  out: ParseOutput;
  warnings: ImportWarning[];
  jump: ReturnType<typeof jumpHostAdder>;
}

/** The SSH gateways, first hop first. */
function gatewaysOf({ host, type, fields }: Session, reader: Reader): number[] {
  const columns = LAYOUTS[type]?.gateway;
  if (!columns) return [];
  const [hosts, ports, users, keys] = columns.map((index) =>
    (fields[index] ?? "").split("__PIPE__").map((v) => unescapeMoba(v.trim())),
  );
  return hosts.flatMap((address, at) => {
    // A bare number is another setting, left by an older version.
    if (!address || /^-?\d+$/.test(address)) return [];
    const count = reader.out.hosts.length;
    const index = reader.jump(
      {
        host: address,
        port: portOf(ports[at], "ssh"),
        username: users[at] === "<default>" ? "" : (users[at] ?? ""),
      },
      host.folder,
    );
    if (index === count && keys[at]) {
      attachKey(
        reader.out.hosts[index],
        reader.files,
        keyPath(keys[at]),
        reader.warnings,
      );
    }
    return [index];
  });
}

/** A proxy, or the SSH server one forwards through. */
function applyProxy(session: Session, reader: Reader, left: string[]): void {
  const { host, type, fields } = session;
  const at = LAYOUTS[type]?.proxy;
  if (at === undefined) return;
  const kind = setting(fields, at) || "0";
  if (kind === "0") return;
  const address = setting(fields, at + 1);
  const username = setting(fields, at + 3);
  const known = (type === "7" ? SFTP_PROXIES : PROXIES)[kind];
  if (known && address) {
    const password = type === "7" ? setting(fields, at + 4) : "";
    host.proxy = {
      type: known,
      host: address,
      port: portOf(fields[at + 2], "ssh"),
      ...(username ? { username } : {}),
      ...(password ? { password } : {}),
    };
    return;
  }
  if (type === "0" && kind === SSH_FORWARDING && address) {
    host.hops = [
      reader.jump(
        { host: address, port: portOf(fields[at + 2], "ssh"), username },
        host.folder,
      ),
    ];
    return;
  }
  left.push("Proxy");
}

/** Sound and RD Gateway of an RDP session. */
function rdpSettings(fields: string[]): ParsedHost["guacamoleConfig"] {
  const sound = AUDIO[setting(fields, 16)];
  // Expert settings, comma separated: features, gateway use, server, login.
  const expert = (fields[31] ?? "").split(",");
  const gateway = setting(fields, 20);
  const unused = expert[1] === "0";
  const login = ["2", "3"].includes(expert[5]) ? (expert[3] ?? "") : "";
  const settings = Object.fromEntries(
    Object.entries({
      ...(sound ? soundSettings(sound) : {}),
      ...(gateway && !unused
        ? gatewaySettings({ host: gateway, username: unescapeMoba(login) })
        : {}),
    }).filter(([, value]) => value !== undefined),
  ) as Record<string, string | boolean>;
  return Object.keys(settings).length ? settings : undefined;
}

function applySettings(session: Session, reader: Reader): void {
  const { host, type, fields } = session;
  const left: string[] = [];
  const hops = gatewaysOf(session, reader);
  if (hops.length) host.hops = hops;
  applyProxy(session, reader, left);
  if (type === "0") {
    if (setting(fields, 34) === "-1") {
      host.sshOptions = { agentForwarding: true };
    }
    if (setting(fields, 7)) left.push("Execute command");
  }
  if (type === "4") {
    const settings = rdpSettings(fields);
    if (settings) host.guacamoleConfig = settings;
  }
  noteLeft(reader.warnings, host.name, left);
}

/** The tab color, a Windows color number: blue, green, red. */
function tabColor(value: string): string | undefined {
  const number = Number(value.trim() || "-1");
  // -1 is unchecked and larger numbers are the default tab color.
  if (!Number.isInteger(number) || number < 0 || number > 0xffffff) {
    return undefined;
  }
  const hex = (shift: number) =>
    ((number >> shift) & 0xff).toString(16).padStart(2, "0");
  return `#${hex(0)}${hex(8)}${hex(16)}`;
}

function readSession(
  name: string,
  value: string,
  settings: string,
  folder: string[],
  reader: Reader,
): void {
  const { out } = reader;
  const fields = settings.split("%");
  const typeCode = fields[0];
  const type = TYPES[typeCode];
  if (!type) {
    out.skipped.push({
      name,
      code: "protocol",
      detail: TYPE_NAMES[typeCode] ?? typeCode,
    });
    return;
  }
  const address = setting(fields, 1);
  if (!address) {
    out.skipped.push({ name, code: "noHost" });
    return;
  }
  const layout = LAYOUTS[typeCode] ?? {};
  const [, , , , , comment = "", color = ""] = value.split("#");
  const host: ParsedHost = {
    name,
    ip: address,
    port: portOf(fields[2], type),
    username: setting(fields, layout.user),
    folder,
    tags: [],
    notes: unescapeMoba(comment.trim()),
    connectionType: type,
  };
  const marked = tabColor(color);
  if (marked) host.color = marked;
  const key = keyPath(setting(fields, layout.key));
  if (key) {
    attachKey(host, reader.files, key, reader.warnings);
    if (!host.key) {
      host.notes = [host.notes, `Key: ${key}`].filter(Boolean).join("\n");
    }
  }
  out.hosts.push(host);
  applySettings({ host, type: typeCode, fields }, reader);
}

export function parseMobaXterm(files: ImportFile[]): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [] };
  const warnings: ImportWarning[] = [];
  const reader = { files, out, warnings, jump: jumpHostAdder(out.hosts) };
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
      readSession(key, value, session[1], folder, reader);
    }
  }
  return { ...out, warnings };
}
