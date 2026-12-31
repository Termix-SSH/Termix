/**
 * Active Directory computers, from a CSV of Get-ADComputer made on a Windows
 * machine. Nothing talks to the directory.
 */

import { parseCsv } from "./csv.js";
import {
  portOf,
  type ConnectionType,
  type ImportFile,
  type ParseOutput,
} from "./types.js";

/** Windows PowerShell 5 starts an export with a "#TYPE" line. */
const withoutTypeLine = (text: string) =>
  text.replace(/^\uFEFF?(?:#TYPE[^\n]*\n)?/, "");

const columnsOf = (header: string[]) =>
  header.map((column) => column.trim().toLowerCase());

export function looksLikeActiveDirectory(text: string): boolean {
  const [header = ""] = withoutTypeLine(text).split(/\r?\n/, 1);
  const [columns = []] = parseCsv(header);
  const names = columnsOf(columns);
  return names.includes("distinguishedname") && names.includes("dnshostname");
}

/** The name parts of a DN. A comma or other mark in a name is escaped. */
function dnParts(dn: string): string[] {
  const parts = dn.match(/(?:\\.|[^\\,])+/g) ?? [];
  return parts.map((part) =>
    part
      .trim()
      // "\2C" is a byte of UTF-8, "\," the mark itself.
      .replace(/(?:\\[0-9a-fA-F]{2})+/g, (bytes) =>
        Buffer.from(bytes.replaceAll("\\", ""), "hex").toString("utf8"),
      )
      .replace(/\\(.)/g, "$1"),
  );
}

/** The organizational units, outermost first. */
export function organizationalUnits(dn: string): string[] {
  return dnParts(dn)
    .filter((part) => /^ou=/i.test(part))
    .map((part) => part.slice(3).trim())
    .filter(Boolean)
    .reverse();
}

function protocolOf(system: string): ConnectionType | null {
  if (/windows|hyper-v/i.test(system)) return "rdp";
  return /linux|ubuntu|debian|red ?hat|rhel|centos|suse|sles|fedora|rocky|alma|unix|bsd/i.test(
    system,
  )
    ? "ssh"
    : null;
}

function readComputers(content: string, out: ParseOutput): void {
  const [header = [], ...rows] = parseCsv(withoutTypeLine(content));
  const columns = columnsOf(header);
  for (const row of rows) {
    const cell = (column: string) => row[columns.indexOf(column)]?.trim() ?? "";
    const address = cell("dnshostname");
    const name = cell("name") || address.split(".")[0] || "?";
    const system = cell("operatingsystem");
    const type = protocolOf(system);
    if (!type) {
      out.skipped.push({ name, code: "os", detail: system || "?" });
    } else if (!address) {
      out.skipped.push({ name, code: "noHost" });
    } else {
      out.hosts.push({
        name,
        ip: address,
        port: portOf(undefined, type),
        username: "",
        folder: organizationalUnits(cell("distinguishedname")),
        tags: [],
        notes: cell("description"),
        connectionType: type,
      });
    }
  }
}

export function parseActiveDirectory(files: ImportFile[]): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [] };
  for (const file of files) readComputers(file.content, out);
  return out;
}
