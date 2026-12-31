import {
  looksLikeActiveDirectory,
  parseActiveDirectory,
} from "./active-directory.js";
import { tunnelSettings } from "../../../hosts/import/port-forwards.js";
import { looksLikeAsbru, parseAsbru } from "./asbru.js";
import { looksLikeCsv, parseCsvHosts } from "./csv.js";
import { looksLikeGuacamole, parseGuacamole } from "./guacamole.js";
import { looksLikeMobaXterm, parseMobaXterm } from "./mobaxterm.js";
import { looksLikeMremoteng, parseMremoteng } from "./mremoteng.js";
import { looksLikeNexterm, parseNexterm } from "./nexterm.js";
import { looksLikeRdp, parseRdpFiles } from "./rdp.js";
import { looksLikePutty, parsePutty } from "./putty.js";
import { looksLikeRemmina, parseRemmina } from "./remmina.js";
import { looksLikeRoyalTs, parseRoyalTs } from "./royalts.js";
import {
  looksLikeSecureCrtIni,
  looksLikeSecureCrtXml,
  parseSecureCrt,
} from "./securecrt.js";
import { looksLikeSshConfig, parseSshConfigFiles } from "./sshconfig.js";
import { looksLikeTabby, parseTabby } from "./tabby.js";
import { looksLikeXpipe, parseXpipe } from "./xpipe.js";
import {
  APP_FORMATS,
  ImportFormatError,
  type AppFormat,
  type ImportFile,
  type Importer,
  type ParseOutput,
  type ParsedHost,
  type ParsedProxy,
} from "./types.js";

export * from "./types.js";

/**
 * The apps hosts can be imported from. Guessing goes down the list, so the
 * loosest check comes last.
 */
const IMPORTERS: Record<AppFormat, Importer> = {
  guacamole: { looksLike: looksLikeGuacamole, parse: parseGuacamole },
  nexterm: { looksLike: looksLikeNexterm, parse: parseNexterm },
  xpipe: { looksLike: looksLikeXpipe, parse: parseXpipe },
  activedirectory: {
    looksLike: looksLikeActiveDirectory,
    parse: parseActiveDirectory,
  },
  royalts: { looksLike: looksLikeRoyalTs, parse: parseRoyalTs },
  mremoteng: { looksLike: looksLikeMremoteng, parse: parseMremoteng },
  securecrt: {
    looksLike: (text) =>
      looksLikeSecureCrtXml(text) || looksLikeSecureCrtIni(text),
    parse: parseSecureCrt,
  },
  putty: { looksLike: looksLikePutty, parse: parsePutty },
  rdp: { looksLike: looksLikeRdp, parse: parseRdpFiles },
  mobaxterm: { looksLike: looksLikeMobaXterm, parse: parseMobaXterm },
  remmina: { looksLike: looksLikeRemmina, parse: parseRemmina },
  asbru: { looksLike: looksLikeAsbru, parse: parseAsbru },
  tabby: { looksLike: looksLikeTabby, parse: parseTabby },
  sshconfig: { looksLike: looksLikeSshConfig, parse: parseSshConfigFiles },
  termius: { looksLike: looksLikeCsv, parse: parseCsvHosts },
};

export function isAppFormat(value: unknown): value is AppFormat {
  return APP_FORMATS.includes(value as AppFormat);
}

/** Guesses the app from the first file one of them recognizes. */
export function detectFormat(files: ImportFile[]): AppFormat | null {
  const formats = Object.keys(IMPORTERS) as AppFormat[];
  for (const file of files.slice(0, 20)) {
    const found = formats.find((format) =>
      IMPORTERS[format].looksLike(file.content),
    );
    if (found) return found;
  }
  return null;
}

export function parseApp(
  format: AppFormat,
  files: ImportFile[],
  password?: string,
): ParseOutput {
  return IMPORTERS[format].parse(files, password);
}

export function parseAuto(
  files: ImportFile[],
  format: AppFormat | null,
  password?: string,
): ParseOutput & { format: AppFormat } {
  const picked = format ?? detectFormat(files);
  if (!picked) {
    throw new ImportFormatError(
      "unknownFormat",
      "The file is not from a supported app",
    );
  }
  return { format: picked, ...parseApp(picked, files, password) };
}

const FOLDER_SEPARATOR = " / ";

/** How a host logs in, going by what the import had for it. */
function authTypeOf(host: ParsedHost): string {
  if (host.key) return "key";
  if (host.password) return "password";
  // A key that was only named: the host is set up for it and needs the file.
  if (host.keyPath) return "key";
  return host.agent ? "agent" : "none";
}

/** One SOCKS5 proxy has its own fields, the other kinds go in the chain. */
function proxyColumns(proxy: ParsedProxy): Record<string, unknown> {
  const { type, host, port, username, password } = proxy;
  const login = {
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
  };
  if (type !== "socks5") {
    return {
      useSocks5: true,
      socks5ProxyChain: [
        { host, port, type: type === "http" ? "http" : 4, ...login },
      ],
    };
  }
  return {
    useSocks5: true,
    socks5Host: host,
    socks5Port: port,
    ...(username ? { socks5Username: username } : {}),
    ...(password ? { socks5Password: password } : {}),
  };
}

/** What the features of a host take over, by their ids. */
function featureColumns(host: ParsedHost): Record<string, unknown> {
  const pluginSettings = {
    ...(host.mac ? { "wake-on-lan": { macAddress: host.mac } } : {}),
    ...(host.tunnels?.length ? { tunnels: tunnelSettings(host.tunnels) } : {}),
  };
  return Object.keys(pluginSettings).length ? { pluginSettings } : {};
}

/** A Termix bulk import row. */
export function toTermixRow(
  host: ParsedHost,
  defaultUsername: string,
): Record<string, unknown> {
  const type = host.connectionType;
  const ssh = type === "ssh";
  const username = host.username || (ssh ? defaultUsername : "");
  return {
    name: host.name,
    ip: host.ip,
    port: host.port,
    username,
    folder: host.folder.join(FOLDER_SEPARATOR) || undefined,
    tags: host.tags.length > 0 ? host.tags : undefined,
    notes: host.notes || undefined,
    connectionType: type,
    authType: ssh ? authTypeOf(host) : host.password ? "password" : "none",
    ...(host.password ? { password: host.password } : {}),
    ...(host.key ? { key: host.key } : {}),
    ...(host.keyPassword ? { keyPassword: host.keyPassword } : {}),
    ...(host.sshOptions ? { sshOptions: host.sshOptions } : {}),
    // The login of the other protocols has its own fields.
    ...(!ssh && username ? { [`${type}User`]: username } : {}),
    ...(!ssh && host.password ? { [`${type}Password`]: host.password } : {}),
    ...(host.domain ? { rdpDomain: host.domain } : {}),
    ...(host.rdpSecurity ? { rdpSecurity: host.rdpSecurity } : {}),
    ...(host.rdpIgnoreCert === undefined
      ? {}
      : { rdpIgnoreCert: host.rdpIgnoreCert }),
    ...(host.guacamoleConfig ? { guacamoleConfig: host.guacamoleConfig } : {}),
    ...(host.proxy ? proxyColumns(host.proxy) : {}),
    ...(host.color ? { color: host.color } : {}),
    ...featureColumns(host),
    enableSsh: ssh,
    enableTerminal: ssh,
    enableFileManager: ssh,
  };
}
