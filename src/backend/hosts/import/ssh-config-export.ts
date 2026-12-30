/**
 * Hosts written as an OpenSSH client config. Every value comes from a host
 * someone may have named, so anything that could start another line or
 * directive is cleaned out or left out with a comment. Passwords are never
 * written.
 */

type Row = Record<string, unknown>;

export interface SshConfigExport {
  config: string;
  /** Private keys, by their path under ~/.ssh. Only when asked for. */
  keys: { path: string; content: string }[];
  /** How many Host entries were written. */
  count: number;
}

const KEY_FOLDER = "termix";
const MAX_ALIAS = 64;
/** Names Windows can't use for a file, which the key files are named by. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const ADDRESS = /^[\p{L}\p{N}_][\p{L}\p{N}._:%-]*$|^::[\p{L}\p{N}.:%]*$/u;
const USER = /^[\p{L}\p{N}_][\p{L}\p{N} ._@\\$+-]*$/u;

const sshRow = (row: Row) =>
  (row.connectionType || "ssh") === "ssh" &&
  row.enableSsh !== false &&
  row.enableSsh !== 0;

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** A comment can't run onto a second line. */
const comment = (value: string) =>
  `# ${value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim()}`;

function aliasFor(name: string, taken: Set<string>): string {
  let base = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+/, "")
    .slice(0, MAX_ALIAS)
    .replace(/[-.]+$/, "");
  if (!base) base = "host";
  if (RESERVED.test(base)) base = `host-${base}`;
  let alias = base;
  for (let n = 2; taken.has(alias.toLowerCase()); n++) alias = `${base}-${n}`;
  taken.add(alias.toLowerCase());
  return alias;
}

function positive(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function jumpIds(row: Row): number[] {
  return Array.isArray(row.jumpHosts)
    ? row.jumpHosts.map((jump) => Number((jump as Row)?.hostId))
    : [];
}

/** Null for a name that could mean something else in the file. */
function userValue(user: string): string | null {
  if (!user) return "";
  if (!USER.test(user) || user.includes("${")) return null;
  return /[ \\]/.test(user) ? `"${user.replaceAll("\\", "\\\\")}"` : user;
}

/** The options of a host that ssh has a keyword for. */
function optionLines(ssh: Row): [string, string | number][] {
  const lines: [string, string | number][] = [];
  if (ssh.agentForwarding === true) lines.push(["ForwardAgent", "yes"]);
  const interval = positive(ssh.keepaliveInterval);
  if (interval) lines.push(["ServerAliveInterval", interval]);
  const max = positive(ssh.keepaliveCountMax);
  if (max) lines.push(["ServerAliveCountMax", max]);
  if (ssh.ipFamily === "ipv4") lines.push(["AddressFamily", "inet"]);
  if (ssh.ipFamily === "ipv6") lines.push(["AddressFamily", "inet6"]);
  return lines;
}

export function renderSshConfig(
  hosts: Row[],
  options: { hostIds?: number[]; includeKeys?: boolean } = {},
): SshConfigExport {
  const byId = new Map(
    hosts.filter(sshRow).map((row) => [Number(row.exportId), row]),
  );

  // Every jump host of a chosen host needs an entry of its own.
  const wanted = new Set<number>();
  const add = (id: number) => {
    const row = byId.get(id);
    if (!row || wanted.has(id)) return;
    wanted.add(id);
    jumpIds(row).forEach(add);
  };
  (options.hostIds ?? [...byId.keys()]).forEach(add);

  const sorted = [...wanted]
    .map((id) => ({ id, row: byId.get(id)! }))
    .sort(
      (a, b) =>
        text(a.row.folder).localeCompare(text(b.row.folder)) ||
        text(a.row.name).localeCompare(text(b.row.name)),
    );
  const taken = new Set<string>();
  const aliases = new Map(
    sorted.map(({ id, row }) => [
      id,
      aliasFor(text(row.name) || text(row.ip), taken),
    ]),
  );

  /** ssh follows the first hop's own ProxyJump, so that must not come back. */
  const loops = (start: number): boolean => {
    const seen = new Set<number>();
    let next: number | undefined = jumpIds(byId.get(start)!)[0];
    while (next !== undefined && byId.has(next) && !seen.has(next)) {
      if (next === start) return true;
      seen.add(next);
      next = jumpIds(byId.get(next)!)[0];
    }
    return false;
  };

  const keys: SshConfigExport["keys"] = [];
  const out = [
    "# Hosts exported from Termix",
    `# Private keys belong in ~/.ssh/${KEY_FOLDER}/ and are not part of this file`,
  ];
  let folder = "";
  let count = 0;

  for (const { id, row } of sorted) {
    const alias = aliases.get(id)!;
    const name = text(row.name);
    const address = text(row.ip).replace(/^\[(.*)\]$/, "$1");
    out.push("");
    if (text(row.folder) !== folder) {
      folder = text(row.folder);
      out.push(comment(`Folder: ${folder || "none"}`));
    }
    if (name && name !== alias) out.push(comment(name));
    if (!ADDRESS.test(address)) {
      out.push(
        comment(`${alias} was left out, its address can't be written here`),
      );
      continue;
    }

    const body: string[] = [];
    const set = (key: string, value: string | number) =>
      body.push(`    ${key} ${value}`);
    const note = (value: string) => body.push(`    ${comment(value)}`);

    set("HostName", address.replaceAll("%", "%%"));
    set("Port", positive(row.port) ?? 22);

    const user = userValue(text(row.username));
    if (user) set("User", user);
    else if (user === null) note("The user name can't be written here");

    if (row.authType === "key") {
      set("IdentityFile", `~/.ssh/${KEY_FOLDER}/${alias}`);
      set("IdentitiesOnly", "yes");
      const key = text(row.key);
      if (options.includeKeys && key) {
        keys.push({
          path: `${KEY_FOLDER}/${alias}`,
          content: `${key.replace(/\r\n?/g, "\n").trimEnd()}\n`,
        });
      }
    }

    for (const [key, value] of optionLines((row.sshOptions ?? {}) as Row)) {
      set(key, value);
    }

    const jumps = jumpIds(row);
    if (jumps.length) {
      const names = jumps.map((jump) => aliases.get(jump));
      if (names.some((jump) => !jump)) {
        note("A jump host is not one of your SSH hosts, so none is set");
      } else if (loops(id)) {
        note("The jump hosts lead back to this host, so none is set");
      } else {
        set("ProxyJump", names.join(","));
      }
    }
    if (row.useSocks5) note("Termix uses a SOCKS proxy for this host");
    if (Array.isArray(row.portKnockSequence) && row.portKnockSequence.length) {
      note("Termix knocks on ports before connecting to this host");
    }

    out.push(`Host ${alias}`, ...body);
    count++;
  }

  return { config: `${out.join("\n")}\n`, keys, count };
}
