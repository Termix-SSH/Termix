/**
 * Royal TS and Royal TSX documents (.rtsz, .rtsx): a flat list of objects
 * under <RTSZDocument>, linked by ID and ParentID. Checked against documents
 * saved by Royal TS V5 to V7. Saved passwords are encrypted by Royal and
 * cannot be read. Notes are HTML and come over as text.
 */

import type { Element } from "@xmldom/xmldom";
import { AUDIO_MODES, soundSettings } from "../../../../types/rdp-sound.js";
import { gatewaySettings } from "./rdp.js";
import {
  attachKey,
  folderParts,
  ImportFormatError,
  portOf,
  splitUserHost,
  type ConnectionType,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
  type SkippedEntry,
} from "./types.js";
import { childElements, parseXml } from "./xml.js";

export function looksLikeRoyalTs(text: string): boolean {
  return /<RTSZDocument[\s/>]/.test(text.slice(0, 2000));
}

interface RoyalObject {
  type: string;
  values: Map<string, string>;
}

const MAX_DEPTH = 64;

function readObject(element: Element): RoyalObject {
  const values = new Map<string, string>();
  for (const child of childElements(element)) {
    values.set(
      (child.localName ?? "").toLowerCase(),
      (child.textContent ?? "").trim(),
    );
  }
  return { type: element.localName ?? "", values };
}

const get = (object: RoyalObject | undefined, key: string): string =>
  object?.values.get(key.toLowerCase()) ?? "";

const flag = (object: RoyalObject, key: string): boolean =>
  get(object, key).toLowerCase() === "true";

/** "vnc://host:port/" and plain "host" or "host:port". */
function readUri(uri: string): { host: string; port: string } {
  const text = uri.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/.*$/, "");
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
  if (bracketed) return { host: bracketed[1], port: bracketed[2] ?? "" };
  if (text.indexOf(":") !== text.lastIndexOf(":")) {
    return { host: text, port: "" };
  }
  const [host, port = ""] = text.split(":");
  return { host, port };
}

/** The protocol of an object, "" for one Termix has none for. */
function protocolOf(object: RoyalObject): ConnectionType | "" | null {
  switch (object.type) {
    case "RoyalSSHConnection": {
      const kind = get(object, "ConnectionType").split(";")[0].toLowerCase();
      if (kind === "telnet" || flag(object, "IsTelnetConnection")) {
        return "telnet";
      }
      return !kind || kind === "ssh" ? "ssh" : "";
    }
    case "RoyalRDSConnection":
    case "RoyalTerminalServicesConnection":
      return "rdp";
    case "RoyalVNCConnection":
      return "vnc";
    case "RoyalFileTransferConnection":
      return /sftp|scp/i.test(get(object, "FileTransferConnectionType"))
        ? "ssh"
        : "";
    default:
      // Folders, credentials, tasks and notes are not connections.
      return object.type.endsWith("Connection") ? "" : null;
  }
}

interface Login {
  username: string;
  keyPath: string;
  hasPassword: boolean;
}

export function parseRoyalTs(files: ImportFile[]): ParseOutput {
  const hosts: ParsedHost[] = [];
  const skipped: SkippedEntry[] = [];
  const warnings: ImportWarning[] = [];

  for (const file of files) {
    if (!looksLikeRoyalTs(file.content)) continue;
    readDocument(file, files, { hosts, skipped, warnings });
  }
  if (!hosts.length && !skipped.length) {
    throw new ImportFormatError(
      "unreadable",
      "No connections found. Encrypted documents can't be read.",
    );
  }
  return { hosts, skipped, warnings };
}

/** The text of HTML notes, a line per paragraph. */
function textOfHtml(html: string): string {
  const ENTITIES: Record<string, string> = {
    nbsp: " ",
    lt: "<",
    gt: ">",
    quot: '"',
    amp: "&",
  };
  return html
    .replace(/<(br|\/p|\/div|\/li)\b[^<>]*>/gi, "\n")
    .replace(/<[^<>]*>/g, "")
    .replace(/&(nbsp|lt|gt|quot|amp);/g, (_, name: string) => ENTITIES[name])
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

/** One document, with what its objects point at. */
interface Doc {
  objects: RoyalObject[];
  byId: Map<string, RoyalObject>;
  /** Credentials by their name. */
  byName: Map<string, RoyalObject>;
  files: ImportFile[];
  out: Required<ParseOutput>;
  /** Jump hosts already added, so each is there once. */
  jumps: Map<string, number>;
}

/** The object and its folders, nearest first. */
function lineage(doc: Doc, object: RoyalObject): RoyalObject[] {
  const list = [object];
  let next = doc.byId.get(get(object, "ParentID"));
  while (next && list.length < MAX_DEPTH && !list.includes(next)) {
    list.push(next);
    next = doc.byId.get(get(next, "ParentID"));
  }
  return list;
}

const fromCredential = (credential: RoyalObject): Login => ({
  username: get(credential, "UserName"),
  keyPath: get(credential, "PrivateKeyPath"),
  hasPassword: !!get(credential, "Password"),
});

/** A login typed into the object itself. */
function ownLogin(object: RoyalObject): Login | undefined {
  const username = get(object, "CredentialUsername");
  const keyPath = get(object, "CredentialKeyFile");
  if (!username && !keyPath) return undefined;
  return {
    username,
    keyPath,
    hasPassword: !!get(object, "CredentialPassword"),
  };
}

/** CredentialMode: 1 parent, 2 given here, 3 by id, 4 by name. */
function loginOf(doc: Doc, object: RoyalObject): Login | undefined {
  for (const level of lineage(doc, object)) {
    const mode = get(level, "CredentialMode");
    if (flag(level, "CredentialFromParent") || mode === "1") continue;
    if (mode === "0") return undefined;
    const referred =
      mode === "3"
        ? doc.byId.get(get(level, "CredentialId"))
        : mode === "4"
          ? doc.byName.get(get(level, "CredentialName"))
          : undefined;
    if (referred) return fromCredential(referred);
    const typed = ownLogin(level);
    if (typed) return typed;
    if (mode === "2") return undefined;
  }
  return undefined;
}

interface JumpHost {
  /** What tells this jump host from the others. */
  key: string;
  name: string;
  address: string;
  port: string;
  username: string;
}

function jumpHost(doc: Doc, jump: JumpHost, folder: string[]): number {
  let index = doc.jumps.get(jump.key);
  if (index === undefined) {
    index =
      doc.out.hosts.push({
        name: jump.name || jump.address,
        ip: jump.address,
        port: portOf(jump.port, "ssh"),
        username: jump.username,
        folder,
        tags: [],
        notes: "",
        connectionType: "ssh",
        implied: true,
      }) - 1;
    doc.jumps.set(jump.key, index);
  }
  return index;
}

/** A Secure Gateway is an SSH server connections are tunnelled through. */
function secureGatewayOf(
  doc: Doc,
  object: RoyalObject,
  folder: string[],
): number | undefined {
  const source = lineage(doc, object).find(
    (level) => !flag(level, "SecureGatewayFromParent"),
  );
  if (!source) return undefined;
  const gateway = doc.byId.get(get(source, "SecureGatewayID"));
  if (!gateway || (get(source, "SecureGatewayUsageMode") || "0") === "0") {
    return undefined;
  }
  const target = readUri(
    get(gateway, "SecureGatewayHost") || get(gateway, "URI"),
  );
  if (!target.host) return undefined;
  const credential =
    doc.byId.get(get(gateway, "SecureGatewayCredentialID")) ??
    doc.byName.get(get(gateway, "SecureGatewayCredentialName"));
  return jumpHost(
    doc,
    {
      key: get(gateway, "ID"),
      name: get(gateway, "Name"),
      address: target.host,
      port: get(gateway, "SecureGatewayPort") || target.port,
      username:
        get(gateway, "SecureGatewayUsername") || get(credential, "UserName"),
    },
    folder,
  );
}

/** The SSH tunnel a VNC connection has of its own. */
function vncTunnelOf(
  doc: Doc,
  object: RoyalObject,
  folder: string[],
): number | undefined {
  if (!flag(object, "SSHTunnelEnabled")) return undefined;
  const written = get(object, "SSHTunnelHost");
  const tunnel = splitUserHost(written);
  const [address, port = ""] = folderParts(tunnel.host, /:/);
  if (!address) return undefined;
  return jumpHost(
    doc,
    { key: written, name: address, address, port, username: tunnel.user },
    folder,
  );
}

interface Gateway {
  settings: Record<string, string>;
  hasPassword: boolean;
}

/** The login an RD Gateway has of its own. */
function rdGatewayLogin(doc: Doc, gateway: RoyalObject, host: string): Gateway {
  // Mode 1 logs in to the gateway as the host does.
  if (get(gateway, "GatewayCredentialMode") === "1") {
    return { settings: gatewaySettings({ host }), hasPassword: false };
  }
  const credential =
    doc.byId.get(get(gateway, "GatewayCredentialID")) ??
    doc.byName.get(get(gateway, "GatewayCredentialName"));
  return {
    settings: gatewaySettings({
      host,
      username: credential
        ? get(credential, "UserName")
        : get(gateway, "GatewayUserName"),
    }),
    hasPassword: credential
      ? !!get(credential, "Password")
      : !!get(gateway, "GatewayPassword"),
  };
}

/** The RD Gateway an RDP connection goes through, its own or a shared one. */
function rdGatewayOf(doc: Doc, object: RoyalObject): Gateway {
  const none = { settings: {}, hasPassword: false };
  const source = lineage(doc, object).find(
    (level) => !flag(level, "RDSGatewayFromParent"),
  );
  if (!source) return none;
  const shared = get(source, "GatewayMode") === "1";
  const gateway = shared
    ? (doc.byId.get(get(source, "RDSGatewayID")) ??
      doc.objects.find(
        (other) =>
          other.type === "RoyalRDSGateway" &&
          get(other, "Name") === get(source, "RDSGatewayName"),
      ))
    : source;
  // 0 never, 1 always, 2 when the host can't be reached directly.
  const usage = get(
    source,
    shared ? "RDSGatewayUsageMode" : "GatewayUsageMethod",
  );
  if (!gateway || !["1", "2"].includes(usage)) return none;
  return rdGatewayLogin(doc, gateway, get(gateway, "GatewayHostName"));
}

function applyRdp(doc: Doc, object: RoyalObject, host: ParsedHost): boolean {
  const domain = /^([^\\]+)\\(.+)$/.exec(host.username);
  if (domain) {
    host.domain = domain[1];
    host.username = domain[2];
  }
  const gateway = rdGatewayOf(doc, object);
  // The numbers of a .rdp file's audiomode.
  const mode = get(object, "AudioRedirectionMode");
  const sound = mode ? AUDIO_MODES[Number(mode)] : undefined;
  const settings = Object.fromEntries(
    Object.entries({
      ...gateway.settings,
      ...(sound ? soundSettings(sound) : {}),
    }).filter(([, value]) => value !== undefined),
  ) as Record<string, string | boolean>;
  if (Object.keys(settings).length) host.guacamoleConfig = settings;
  return gateway.hasPassword;
}

function applySsh(
  doc: Doc,
  object: RoyalObject,
  host: ParsedHost,
  login: Login | undefined,
): void {
  if (flag(object, "SSHAllowAgentForwarding")) {
    host.sshOptions = { agentForwarding: true };
  }
  if (login?.keyPath) {
    attachKey(host, doc.files, login.keyPath, doc.out.warnings);
  }
}

function readConnection(
  doc: Doc,
  object: RoyalObject,
  type: ConnectionType | "",
  parents: RoyalObject[],
): void {
  const uri = get(object, "URI") || get(object, "ComputerName");
  const name = get(object, "Name") || uri || object.type;
  if (!type) {
    doc.out.skipped.push({
      name,
      code: "protocol",
      detail: object.type.replace(/^Royal|Connection$/g, ""),
    });
    return;
  }
  const target = readUri(uri);
  if (!target.host) {
    doc.out.skipped.push({ name, code: "noHost" });
    return;
  }
  const folder = parents
    .filter((parent) => parent.type === "RoyalFolder")
    .map((parent) => get(parent, "Name"))
    .filter(Boolean)
    .reverse();
  const port =
    get(object, type === "rdp" ? "RDPPort" : "Port") ||
    get(object, type === "vnc" ? "VNCPort" : "Port") ||
    target.port;
  const login = loginOf(doc, object);
  const inUri = splitUserHost(target.host);
  const host: ParsedHost = {
    name,
    ip: inUri.host,
    port: portOf(port, type),
    username: login?.username || inUri.user,
    folder,
    tags: [],
    notes: [get(object, "Description"), textOfHtml(get(object, "Notes"))]
      .filter(Boolean)
      .join("\n"),
    connectionType: type,
  };
  const gatewayPassword = type === "rdp" && applyRdp(doc, object, host);
  if (login?.hasPassword || gatewayPassword) {
    doc.out.warnings.push({ name, code: "password" });
  }
  if (type === "ssh") applySsh(doc, object, host, login);

  let via = secureGatewayOf(doc, object, folder);
  if (type === "vnc") via = vncTunnelOf(doc, object, folder) ?? via;
  if (via !== undefined) host.hops = [via];
  doc.out.hosts.push(host);
}

function readDocument(
  file: ImportFile,
  files: ImportFile[],
  out: Required<ParseOutput>,
): void {
  const objects = childElements(parseXml(file.content)).map(readObject);
  const doc: Doc = {
    objects,
    byId: new Map(),
    byName: new Map(),
    files,
    out,
    jumps: new Map(),
  };
  for (const object of objects) {
    if (get(object, "ID")) doc.byId.set(get(object, "ID"), object);
    if (object.type === "RoyalCredential") {
      doc.byName.set(get(object, "Name"), object);
    }
  }
  for (const object of objects) {
    const type = protocolOf(object);
    if (type === null) continue;
    const parents = lineage(doc, object).slice(1);
    if (parents.some((parent) => parent.type === "RoyalTrash")) continue;
    readConnection(doc, object, type, parents);
  }
}
