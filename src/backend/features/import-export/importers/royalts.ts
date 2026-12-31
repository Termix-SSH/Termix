/**
 * Royal TS and Royal TSX documents (.rtsz, .rtsx): a flat list of objects
 * under <RTSZDocument>, linked by ID and ParentID. Checked against documents
 * saved by Royal TS V5 to V7. Saved passwords are encrypted by Royal and
 * cannot be read.
 */

import type { Element } from "@xmldom/xmldom";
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

function readDocument(
  file: ImportFile,
  files: ImportFile[],
  out: Required<ParseOutput>,
): void {
  const objects = childElements(parseXml(file.content)).map(readObject);
  const byId = new Map<string, RoyalObject>();
  const byName = new Map<string, RoyalObject>();
  for (const object of objects) {
    if (get(object, "ID")) byId.set(get(object, "ID"), object);
    if (object.type === "RoyalCredential") {
      byName.set(get(object, "Name"), object);
    }
  }

  /** The object and its folders, nearest first. */
  const lineage = (object: RoyalObject): RoyalObject[] => {
    const list = [object];
    let next = byId.get(get(object, "ParentID"));
    while (next && list.length < MAX_DEPTH && !list.includes(next)) {
      list.push(next);
      next = byId.get(get(next, "ParentID"));
    }
    return list;
  };

  const fromCredential = (credential: RoyalObject): Login => ({
    username: get(credential, "UserName"),
    keyPath: get(credential, "PrivateKeyPath"),
    hasPassword: !!get(credential, "Password"),
  });

  /** CredentialMode: 1 parent, 2 given here, 3 by id, 4 by name. */
  const loginOf = (object: RoyalObject): Login | undefined => {
    for (const level of lineage(object)) {
      const mode = get(level, "CredentialMode");
      if (flag(level, "CredentialFromParent") || mode === "1") continue;
      if (mode === "0") return undefined;
      const byIdFound = byId.get(get(level, "CredentialId"));
      if (mode === "3" && byIdFound) return fromCredential(byIdFound);
      const named = byName.get(get(level, "CredentialName"));
      if (mode === "4" && named) return fromCredential(named);
      const username = get(level, "CredentialUsername");
      const keyPath = get(level, "CredentialKeyFile");
      if (username || keyPath) {
        return {
          username,
          keyPath,
          hasPassword: !!get(level, "CredentialPassword"),
        };
      }
      if (mode === "2") return undefined;
    }
    return undefined;
  };

  const jumps = new Map<string, number>();
  const jumpHost = (
    key: string,
    name: string,
    address: string,
    port: string,
    username: string,
    folder: string[],
  ): number => {
    let index = jumps.get(key);
    if (index === undefined) {
      index =
        out.hosts.push({
          name: name || address,
          ip: address,
          port: portOf(port, "ssh"),
          username,
          folder,
          tags: [],
          notes: "",
          connectionType: "ssh",
          implied: true,
        }) - 1;
      jumps.set(key, index);
    }
    return index;
  };

  /** A Secure Gateway is an SSH server connections are tunnelled through. */
  const gatewayOf = (
    object: RoyalObject,
    folder: string[],
  ): number | undefined => {
    const source = lineage(object).find(
      (level) => !flag(level, "SecureGatewayFromParent"),
    );
    if (!source) return undefined;
    const gateway = byId.get(get(source, "SecureGatewayID"));
    if (!gateway || (get(source, "SecureGatewayUsageMode") || "0") === "0") {
      return undefined;
    }
    const target = readUri(
      get(gateway, "SecureGatewayHost") || get(gateway, "URI"),
    );
    if (!target.host) return undefined;
    const credential =
      byId.get(get(gateway, "SecureGatewayCredentialID")) ??
      byName.get(get(gateway, "SecureGatewayCredentialName"));
    const username =
      get(gateway, "SecureGatewayUsername") || get(credential, "UserName");
    return jumpHost(
      get(gateway, "ID"),
      get(gateway, "Name"),
      target.host,
      get(gateway, "SecureGatewayPort") || target.port,
      username,
      folder,
    );
  };

  /** The RD Gateway an RDP connection goes through, its own or a shared one. */
  const rdGatewayOf = (
    object: RoyalObject,
  ): { settings: Record<string, string>; hasPassword: boolean } => {
    const none = { settings: {}, hasPassword: false };
    const source = lineage(object).find(
      (level) => !flag(level, "RDSGatewayFromParent"),
    );
    if (!source) return none;
    const shared = get(source, "GatewayMode") === "1";
    const gateway = shared
      ? (byId.get(get(source, "RDSGatewayID")) ??
        objects.find(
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
    const host = get(gateway, "GatewayHostName");
    // Mode 1 logs in to the gateway as the host does.
    if (get(gateway, "GatewayCredentialMode") === "1") {
      return { settings: gatewaySettings({ host }), hasPassword: false };
    }
    const credential =
      byId.get(get(gateway, "GatewayCredentialID")) ??
      byName.get(get(gateway, "GatewayCredentialName"));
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
  };

  for (const object of objects) {
    const type = protocolOf(object);
    if (type === null) continue;
    const parents = lineage(object).slice(1);
    if (parents.some((parent) => parent.type === "RoyalTrash")) continue;
    const uri = get(object, "URI") || get(object, "ComputerName");
    const name = get(object, "Name") || uri || object.type;
    if (!type) {
      out.skipped.push({
        name,
        code: "protocol",
        detail: object.type.replace(/^Royal|Connection$/g, ""),
      });
      continue;
    }
    const target = readUri(uri);
    if (!target.host) {
      out.skipped.push({ name, code: "noHost" });
      continue;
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
    const login = loginOf(object);
    const inUri = splitUserHost(target.host);
    const host: ParsedHost = {
      name,
      ip: inUri.host,
      port: portOf(port, type),
      username: login?.username || inUri.user,
      folder,
      tags: [],
      notes: get(object, "Description"),
      connectionType: type,
    };
    const domain = /^([^\\]+)\\(.+)$/.exec(host.username);
    if (type === "rdp" && domain) {
      host.domain = domain[1];
      host.username = domain[2];
    }
    const rdGateway = type === "rdp" ? rdGatewayOf(object) : null;
    if (rdGateway?.settings["gateway-hostname"]) {
      host.guacamoleConfig = rdGateway.settings;
    }
    if (login?.hasPassword || rdGateway?.hasPassword) {
      out.warnings.push({ name, code: "password" });
    }
    if (type === "ssh") {
      if (flag(object, "SSHAllowAgentForwarding")) {
        host.sshOptions = { agentForwarding: true };
      }
      if (login?.keyPath) {
        attachKey(host, files, login.keyPath, out.warnings);
      }
    }

    let via = gatewayOf(object, folder);
    if (type === "vnc" && flag(object, "SSHTunnelEnabled")) {
      const tunnel = splitUserHost(get(object, "SSHTunnelHost"));
      const address = folderParts(tunnel.host, /:/);
      if (address[0]) {
        via = jumpHost(
          get(object, "SSHTunnelHost"),
          address[0],
          address[0],
          address[1] ?? "",
          tunnel.user,
          folder,
        );
      }
    }
    if (via !== undefined) host.hops = [via];
    out.hosts.push(host);
  }
}
