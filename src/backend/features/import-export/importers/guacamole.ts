/**
 * Apache Guacamole 1.6.0: user-mapping.xml, a plain SQL dump of its database,
 * and the JSON, CSV and YAML files of its connection batch import.
 */

import type { Element } from "@xmldom/xmldom";
import { parseCsv } from "./csv.js";
import { mentionsTable, readSqlTables, sqlText } from "./sql-dump.js";
import {
  folderPath,
  ImportFormatError,
  portOf,
  type ConnectionType,
  type ImportFile,
  type ParsedHost,
  type ParseOutput,
} from "./types.js";
import { childElements, parseXml } from "./xml.js";
import { parseYaml } from "./yaml.js";

interface Connection {
  name: string;
  protocol: string;
  folder: string[];
  params: [string, string][];
}

/** Guacamole writes these as "true", a host keeps a switch. */
const SWITCHES = new Set([
  "console",
  "disable-audio",
  "disable-copy",
  "disable-download",
  "disable-paste",
  "disable-upload",
  "enable-desktop-composition",
  "enable-drive",
  "enable-font-smoothing",
  "enable-full-window-drag",
  "enable-menu-animations",
  "enable-printing",
  "enable-theming",
  "enable-wallpaper",
  "force-lossless",
  "read-only",
  "recording-exclude-mouse",
  "recording-exclude-output",
  "recording-include-keys",
  "swap-red-blue",
]);

/** Settings a host keeps under the name Guacamole gives them. */
const SETTINGS = new Set([
  "backspace",
  "client-name",
  "clipboard-encoding",
  "color-depth",
  "color-scheme",
  "cursor",
  "dpi",
  "drive-name",
  "encodings",
  "font-size",
  "gateway-domain",
  "gateway-hostname",
  "gateway-password",
  "gateway-port",
  "gateway-username",
  "height",
  "initial-program",
  "kdc-url",
  "load-balance-info",
  "login-failure-regex",
  "login-success-regex",
  "normalize-clipboard",
  "password-regex",
  "preconnection-blob",
  "preconnection-id",
  "remote-app",
  "remote-app-args",
  "remote-app-dir",
  "resize-method",
  "scrollback",
  "server-layout",
  "terminal-type",
  "timezone",
  "username-regex",
  "width",
]);

const TABLES = [
  "guacamole_connection",
  "guacamole_connection_parameter",
  "guacamole_connection_group",
];

/** ${GUAC_USERNAME} and friends, filled in by Guacamole at login. */
const TOKEN = /\$\{[A-Z][A-Z0-9_]*(?::[A-Z]+)?\}/;

const isSql = (text: string) =>
  mentionsTable(text, "guacamole_connection") ||
  mentionsTable(text, "guacamole_connection_parameter");

const isXml = (text: string) => /<user-mapping[\s/>]/.test(text);

const isJson = (text: string) =>
  /^\uFEFF?\s*\[/.test(text) &&
  /"protocol"\s*:/.test(text) &&
  /"parameters"\s*:/.test(text);

const isYaml = (text: string) =>
  /^-[ \t]+[\w-]+:/m.test(text) &&
  /^[- \t]*protocol:/m.test(text) &&
  /^[- \t]*parameters:/m.test(text);

/** A batch CSV, told apart from any other list of hosts by its own columns. */
function isCsv(text: string): boolean {
  const [header = "", first = ""] = text.split(/\r?\n/, 2);
  const [columns = []] = parseCsv(header);
  const names = columns.map((column) => column.trim().toLowerCase());
  const has = (name: string) => names.includes(name);
  if (!has("name") || !has("protocol")) return false;
  if (!has("hostname") && !has("hostname (parameter)")) return false;
  return (
    has("parentidentifier") ||
    (has("users") && has("groups")) ||
    names.some((name) => / \((parameter|attribute)\)$/.test(name)) ||
    /(^|[,;\t])"?ROOT(\/|"?([,;\t]|$))/.test(first)
  );
}

export function looksLikeGuacamole(text: string): boolean {
  return (
    isXml(text) || isSql(text) || isJson(text) || isYaml(text) || isCsv(text)
  );
}

const textOf = (element: Element): string => element.textContent?.trim() ?? "";

function xmlConnection(element: Element, name: string): Connection {
  const protocol = childElements(element, "protocol")[0];
  return {
    name,
    protocol: protocol ? textOf(protocol) : "",
    folder: [],
    params: childElements(element, "param").map((param) => [
      param.getAttribute("name") ?? "",
      textOf(param),
    ]),
  };
}

function fromXml(text: string): Connection[] {
  const out: Connection[] = [];
  for (const user of childElements(parseXml(text), "authorize")) {
    // A user with one connection gives it right here.
    if (childElements(user, "protocol").length) {
      out.push(xmlConnection(user, "DEFAULT"));
    }
    for (const connection of childElements(user, "connection")) {
      out.push(
        xmlConnection(connection, connection.getAttribute("name") ?? ""),
      );
    }
  }
  return out;
}

function fromSql(text: string): Connection[] {
  const tables = readSqlTables(text, TABLES);
  const groups = new Map(
    tables.get("guacamole_connection_group")!.map((row) => [
      sqlText(row.connection_group_id),
      {
        name: sqlText(row.connection_group_name),
        parent: sqlText(row.parent_id),
      },
    ]),
  );
  const params = new Map<string, [string, string][]>();
  for (const row of tables.get("guacamole_connection_parameter")!) {
    const id = sqlText(row.connection_id);
    const list = params.get(id) ?? [];
    list.push([sqlText(row.parameter_name), sqlText(row.parameter_value)]);
    params.set(id, list);
  }
  return tables.get("guacamole_connection")!.map((row) => ({
    name: sqlText(row.connection_name),
    protocol: sqlText(row.protocol),
    folder: folderPath(sqlText(row.parent_id), groups),
    params: params.get(sqlText(row.connection_id)) ?? [],
  }));
}

/** "ROOT/Parent/Child", where ROOT and the slashes are optional. */
function groupPath(value: string): string[] {
  const parts = value
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts[0] === "ROOT" ? parts.slice(1) : parts;
}

const scalar = (value: unknown): string =>
  ["string", "number", "boolean"].includes(typeof value) ? String(value) : "";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function fromList(value: unknown): Connection[] {
  if (!Array.isArray(value)) {
    throw new ImportFormatError(
      "unreadable",
      "The file is not a list of connections",
    );
  }
  return value.map((item) => {
    const entry = record(item);
    return {
      name: scalar(entry.name),
      protocol: scalar(entry.protocol),
      folder: groupPath(scalar(entry.group)),
      params: Object.entries(record(entry.parameters)).map(([key, param]) => [
        key,
        scalar(param),
      ]),
    };
  });
}

function fromJson(text: string): Connection[] {
  try {
    return fromList(JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch (error) {
    if (error instanceof ImportFormatError) throw error;
    throw new ImportFormatError("unreadable", "The file is not valid JSON");
  }
}

/** Columns of a batch CSV that are not connection parameters. */
const NOT_PARAMS = new Set([
  "name",
  "protocol",
  "group",
  "parentidentifier",
  "users",
  "groups",
]);

function fromCsv(text: string): Connection[] {
  const [header = [], ...rows] = parseCsv(text);
  const names = header.map((column) => column.trim().toLowerCase());
  return rows.map((row) => {
    const cell = (name: string) => row[names.indexOf(name)]?.trim() ?? "";
    const params: [string, string][] = [];
    names.forEach((column, index) => {
      if (NOT_PARAMS.has(column) || column.endsWith(" (attribute)")) return;
      params.push([column.replace(/ \(parameter\)$/, ""), row[index] ?? ""]);
    });
    return {
      name: cell("name"),
      protocol: cell("protocol"),
      folder: groupPath(cell("group")),
      params,
    };
  });
}

function connectionsOf(files: ImportFile[]): Connection[] {
  const sql = files.filter((file) => isSql(file.content));
  // Each table may have been dumped to a file of its own.
  if (sql.length) return fromSql(sql.map((file) => file.content).join("\n"));
  const known = files.filter((file) => looksLikeGuacamole(file.content));
  return (known.length ? known : files.slice(0, 1)).flatMap(({ content }) => {
    if (isXml(content)) return fromXml(content);
    if (isJson(content)) return fromJson(content);
    if (isYaml(content)) return fromList(parseYaml(content));
    return fromCsv(content);
  });
}

function protocolOf(value: string): ConnectionType | null {
  const protocol = value.trim().toLowerCase();
  return protocol === "ssh" ||
    protocol === "telnet" ||
    protocol === "rdp" ||
    protocol === "vnc"
    ? protocol
    : null;
}

/** The parameters with a real value, and the names of the ones with a token. */
function realValues(params: Connection["params"]) {
  const values = new Map<string, string>();
  const tokens: string[] = [];
  for (const [name, value] of params) {
    const key = name.trim().toLowerCase();
    if (!key || !value) continue;
    if (TOKEN.test(value)) tokens.push(key);
    else values.set(key, value);
  }
  return { values, tokens };
}

type Take = (key: string) => string;

/** What only an SSH or only an RDP connection has. */
function addOwnSettings(host: ParsedHost, take: Take): void {
  if (host.connectionType === "ssh") {
    const key = take("private-key");
    if (key) host.key = key;
    const passphrase = take("passphrase");
    if (passphrase) host.keyPassword = passphrase;
    const interval = Number.parseInt(take("server-alive-interval"), 10);
    if (interval > 0) host.sshOptions = { keepaliveInterval: interval };
  }
  if (host.connectionType === "rdp") {
    const domain = take("domain");
    if (domain) host.domain = domain;
    const security = take("security");
    if (security) host.rdpSecurity = security;
    const ignoreCert = take("ignore-cert");
    if (ignoreCert) host.rdpIgnoreCert = ignoreCert === "true";
  }
}

function displaySettings(
  values: Map<string, string>,
  take: Take,
): Record<string, string | boolean> {
  const config: Record<string, string | boolean> = {};
  for (const key of values.keys()) {
    if (SWITCHES.has(key)) config[key] = take(key) === "true";
    else if (SETTINGS.has(key)) config[key] = take(key);
  }
  // Termix calls the microphone switch by another name.
  if (take("enable-audio-input") === "true") config.microphone = true;
  return config;
}

function addConnection(connection: Connection, out: ParseOutput): void {
  const { values, tokens } = realValues(connection.params);
  const address = values.get("hostname") ?? "";
  const name = connection.name || address || "?";
  const type = protocolOf(connection.protocol);
  if (!type) {
    out.skipped.push({
      name,
      code: "protocol",
      detail: connection.protocol || "?",
    });
    return;
  }
  if (!address) {
    out.skipped.push({ name, code: "noHost" });
    return;
  }

  const used = new Set<string>(["hostname"]);
  const take: Take = (key) => {
    used.add(key);
    return values.get(key) ?? "";
  };
  const host: ParsedHost = {
    name,
    ip: address,
    port: portOf(take("port"), type),
    username: take("username"),
    folder: connection.folder,
    tags: [],
    notes: "",
    connectionType: type,
  };
  const password = take("password");
  if (password) host.password = password;
  addOwnSettings(host, take);
  if (type !== "ssh") {
    const config = displaySettings(values, take);
    if (Object.keys(config).length) host.guacamoleConfig = config;
  }
  out.hosts.push(host);

  const left = [...values.keys()].filter((key) => !used.has(key)).sort();
  if (left.length) {
    out.warnings!.push({ name, code: "notTaken", detail: left.join(", ") });
  }
  if (tokens.length) {
    out.warnings!.push({ name, code: "token", detail: tokens.join(", ") });
  }
}

export function parseGuacamole(files: ImportFile[]): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [], warnings: [] };
  for (const connection of connectionsOf(files)) addConnection(connection, out);
  return out;
}
