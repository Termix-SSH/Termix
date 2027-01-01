/** Remote Desktop files (.rdp), as mstsc and gateways hand them out. */
import { AUDIO_MODES, soundSettings } from "../../../../types/rdp-sound.js";
import {
  ImportFormatError,
  portOf,
  type ImportFile,
  type ParseOutput,
  type ParsedHost,
} from "./types.js";

/** gatewayusagemethod: 1 always, 2 when the host can't be reached directly. */
const USES_GATEWAY = new Set(["1", "2"]);

export interface RdGateway {
  /** A name, or name:port. */
  host: string;
  username?: string;
  password?: string;
  domain?: string;
}

/** "DOMAIN\user" split up. "user@domain" stays whole, as Windows wants it. */
function splitDomain(user: string): {
  username: string;
  domain?: string;
} {
  const match = /^([^\\]+)\\(.+)$/.exec(user.trim());
  return match
    ? { domain: match[1], username: match[2] }
    : { username: user.trim() };
}

/** "host", "host:port", "[v6]:port" or a bare IPv6 address. */
function hostAndPort(text: string): { host: string; port: string } {
  const value = text.trim();
  const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(value);
  if (bracket) return { host: bracket[1], port: bracket[2] ?? "" };
  const plain = /^([^:]+):(\d+)$/.exec(value);
  return plain ? { host: plain[1], port: plain[2] } : { host: value, port: "" };
}

/** An RD Gateway as the settings an RDP host keeps. */
export function gatewaySettings(gateway: RdGateway): Record<string, string> {
  const { host, port } = hostAndPort(gateway.host);
  if (!host) return {};
  const login = splitDomain(gateway.username ?? "");
  const settings = {
    "gateway-hostname": host,
    "gateway-port": port,
    "gateway-username": login.username,
    "gateway-password": gateway.password ?? "",
    "gateway-domain": gateway.domain || login.domain || "",
  };
  return Object.fromEntries(
    Object.entries(settings).filter(([, value]) => value),
  );
}

/** "name:type:value" lines. The value may have colons. */
function readSettings(text: string): Map<string, string> {
  const settings = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([^:\s][^:]*):[sib]:(.*)$/i.exec(line);
    if (match) settings.set(match[1].trim().toLowerCase(), match[2].trim());
  }
  return settings;
}

export function looksLikeRdp(text: string): boolean {
  return /^[ \t]*(?:alternate )?full address:s:/im.test(text);
}

function parseRdpFile(file: ImportFile): ParsedHost | null {
  const settings = readSettings(file.content);
  const get = (key: string) => settings.get(key) ?? "";
  const target = hostAndPort(
    get("full address") || get("alternate full address"),
  );
  if (!target.host) return null;
  const login = splitDomain(get("username"));
  const options: Record<string, string> = {
    ...(USES_GATEWAY.has(get("gatewayusagemethod"))
      ? gatewaySettings({ host: get("gatewayhostname") })
      : {}),
    ...(get("remoteapplicationmode") === "1"
      ? {
          "remote-app": get("remoteapplicationprogram"),
          "remote-app-args": get("remoteapplicationcmdline"),
        }
      : {
          "initial-program": get("alternate shell"),
        }),
    "load-balance-info": get("loadbalanceinfo"),
  };
  const microphone = get("audiocapturemode") === "1";
  const sound = /^[012]$/.test(get("audiomode"))
    ? AUDIO_MODES[Number(get("audiomode"))]
    : null;
  const guacamoleConfig: Record<string, string | boolean> = Object.fromEntries([
    ...Object.entries(options).filter(([, value]) => value),
    ...Object.entries(soundSettings(sound)).filter(
      ([, value]) => value !== undefined,
    ),
    ...(microphone ? [["microphone", true]] : []),
  ]);
  const domain = login.domain || get("domain");
  return {
    name: fileTitle(file.name) || target.host,
    ip: target.host,
    port: portOf(target.port || get("server port"), "rdp"),
    username: login.username,
    folder: [],
    tags: [],
    notes: "",
    connectionType: "rdp",
    ...(domain ? { domain } : {}),
    ...(Object.keys(guacamoleConfig).length ? { guacamoleConfig } : {}),
  };
}

function fileTitle(name: string): string {
  return (name.split(/[\\/]/).pop() ?? "").replace(/\.rdp$/i, "").trim();
}

export function parseRdpFiles(files: ImportFile[]): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [], warnings: [] };
  for (const file of files) {
    const host = parseRdpFile(file);
    if (host) {
      out.hosts.push(host);
      // The saved password only opens on the Windows PC that wrote it.
      if (/^[ \t]*password 51:b:\S/im.test(file.content)) {
        out.warnings?.push({ name: host.name, code: "password" });
      }
    }
    // A picked folder has other files in it.
    else if (/\.rdp$/i.test(file.name)) {
      out.skipped.push({ name: fileTitle(file.name), code: "noHost" });
    }
  }
  if (!out.hosts.length && !out.skipped.length) {
    throw new ImportFormatError("unreadable", "No .rdp files found");
  }
  return out;
}
