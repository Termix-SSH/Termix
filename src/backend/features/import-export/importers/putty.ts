/**
 * PuTTY sessions from a registry export of
 * HKEY_CURRENT_USER\Software\SimonTatham\PuTTY\Sessions (regedit or
 * `reg export HKCU\Software\SimonTatham putty.reg`). Proxy passwords are in
 * it as written, login passwords are not saved by PuTTY at all.
 */

import { sshForward } from "../../../hosts/import/port-forwards.js";
import {
  attachKey,
  jumpHostAdder,
  noteLeft,
  portOf,
  splitUserHost,
  type ConnectionType,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParsedProxy,
  type ParseOutput,
} from "./types.js";

const SESSION_KEY =
  /^\[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\([^\]\\]+)\]$/i;

/** ProxyMethod: the types of PROXY_* in putty.h. */
const PROXIES: Record<string, ParsedProxy["type"]> = {
  "1": "socks4",
  "2": "socks5",
  "3": "http",
};
const PROXY_SSH = "6";

type Values = Record<string, string>;

interface Session {
  host: ParsedHost;
  values: Values;
}

interface Reader {
  out: ParseOutput;
  warnings: ImportWarning[];
  jump: ReturnType<typeof jumpHostAdder>;
}

const PROTOCOLS: Record<string, ConnectionType> = {
  ssh: "ssh",
  telnet: "telnet",
};

export function looksLikePutty(text: string): boolean {
  return /SimonTatham\\PuTTY\\Sessions\\/i.test(text);
}

function unescapeReg(value: string): string {
  return value.replace(/\\(["\\])/g, "$1");
}

function sessionName(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function applyProxy(
  { host, values }: Session,
  reader: Reader,
  left: string[],
): void {
  const method = values.ProxyMethod ?? "0";
  if (method === "0") return;
  const address = (values.ProxyHost ?? "").trim();
  const username = (values.ProxyUsername ?? "").trim();
  const port = portOf(values.ProxyPort, "ssh");
  const type = PROXIES[method];
  if (type && address) {
    host.proxy = {
      type,
      host: address,
      port,
      ...(username ? { username } : {}),
      ...(values.ProxyPassword ? { password: values.ProxyPassword } : {}),
    };
  } else if (method === PROXY_SSH && address) {
    // The proxy may be the name of another saved session.
    const saved = reader.out.hosts.findIndex((other) => other.name === address);
    host.hops = [
      saved >= 0 && reader.out.hosts[saved] !== host
        ? saved
        : reader.jump({ host: address, port, username }, host.folder),
    ];
  } else {
    left.push("Proxy");
  }
}

/** Port forwards, written as "L8080=host:80,R9000=host:22,D1080". */
function applyForwards({ host, values }: Session, left: string[]): void {
  for (const entry of (values.PortForwardings ?? "").split(",")) {
    if (!entry) continue;
    const match = /^[46A]?([LRD])([^=]*)(?:=(.*))?$/.exec(entry);
    const [, kind, listen = "", target = ""] = match ?? [];
    const mode =
      kind === "D" || target === "D"
        ? "dynamic"
        : kind === "R"
          ? "remote"
          : "local";
    const forward =
      kind &&
      sshForward(mode, mode === "dynamic" ? listen : `${listen}:${target}`);
    if (forward) (host.tunnels ??= []).push(forward);
    else left.push(`Port forwarding ${entry}`);
  }
}

function applySsh(session: Session, files: ImportFile[], reader: Reader): void {
  const { host, values } = session;
  const left: string[] = [];
  const keyFile = values.PublicKeyFile?.trim();
  if (keyFile) {
    attachKey(host, files, keyFile, reader.warnings);
    if (!host.key) host.notes = `Key: ${keyFile}`;
  }
  const keepalive =
    Number(values.PingInterval ?? 0) * 60 +
    Number(values.PingIntervalSecs ?? 0);
  const sshOptions = {
    ...(values.AgentFwd === "1" ? { agentForwarding: true } : {}),
    ...(keepalive > 0 ? { keepaliveInterval: keepalive } : {}),
  };
  if (Object.keys(sshOptions).length) host.sshOptions = sshOptions;
  applyProxy(session, reader, left);
  applyForwards(session, left);
  if (values.RemoteCommand) left.push("Remote command");
  noteLeft(reader.warnings, host.name, left);
}

export function parsePutty(files: ImportFile[]): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [] };
  const warnings: ImportWarning[] = [];
  const reader = { out, warnings, jump: jumpHostAdder(out.hosts) };
  const sshSessions: Session[] = [];
  for (const file of files) {
    const sessions: Array<{ name: string; values: Values }> = [];
    let current: { name: string; values: Values } | null = null;
    for (const rawLine of file.content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith("[")) {
        const match = line.match(SESSION_KEY);
        current = match ? { name: sessionName(match[1]), values: {} } : null;
        if (current) sessions.push(current);
        continue;
      }
      if (!current) continue;
      const string = line.match(/^"([^"]+)"="((?:[^"\\]|\\.)*)"$/);
      if (string) {
        current.values[string[1]] = unescapeReg(string[2]);
        continue;
      }
      const dword = line.match(/^"([^"]+)"=dword:([0-9a-f]{1,8})$/i);
      if (dword)
        current.values[dword[1]] = String(Number.parseInt(dword[2], 16));
    }

    for (const { name, values } of sessions) {
      const hostField = (values.HostName ?? "").trim();
      if (!hostField) {
        // Default Settings and empty templates carry no host.
        if (name !== "Default Settings") {
          out.skipped.push({ name, code: "noHost" });
        }
        continue;
      }
      const protocol = (values.Protocol ?? "ssh").toLowerCase();
      const type = PROTOCOLS[protocol];
      if (!type) {
        out.skipped.push({ name, code: "protocol", detail: protocol });
        continue;
      }
      const { user, host } = splitUserHost(hostField);
      const parsed: ParsedHost = {
        name,
        ip: host,
        port: portOf(values.PortNumber, type),
        username: (values.UserName ?? "").trim() || user,
        folder: [],
        tags: [],
        notes: "",
        connectionType: type,
      };
      out.hosts.push(parsed);
      if (type === "ssh") sshSessions.push({ host: parsed, values });
    }
  }
  // Read last, so a proxy that names another session is found.
  for (const session of sshSessions) applySsh(session, files, reader);
  return { ...out, warnings };
}
