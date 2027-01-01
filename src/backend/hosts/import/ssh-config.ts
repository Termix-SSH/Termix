/**
 * Reads an OpenSSH client config the way ssh does: the first value found wins,
 * "Host *" and pattern blocks apply to the hosts they match, and jumps come
 * from ProxyJump or ProxyCommand. Nothing in the file is ever run.
 */

import { portForward, type PortForward } from "./port-forwards.js";

/** A file picked along with the config, for Include and IdentityFile. */
export interface SshConfigFile {
  name: string;
  content: string;
}

export interface SshConfigHop {
  host: string;
  user?: string;
  port?: number;
  identityFile?: string;
}

export interface SshConfigWarning {
  name: string;
  code: "proxyCommand" | "proxyJump" | "match" | "include" | "noHostName";
  detail?: string;
}

export interface SshConfigHost {
  name: string;
  /** Further names from the same Host line. */
  aliases: string[];
  hostname: string;
  user?: string;
  port?: number;
  identityFile?: string;
  forwardAgent?: boolean;
  serverAliveInterval?: number;
  serverAliveCountMax?: number;
  ipFamily?: "ipv4" | "ipv6";
  forwards?: PortForward[];
  /** Forward lines a tunnel can't hold. */
  unreadForwards?: string[];
  /** The SOCKS or HTTP proxy a ProxyCommand connects through. */
  proxy?: SshConfigProxy;
  /** Direct jumps, first hop first, as indexes into the host list. */
  hops: number[];
  /** Not a Host of the file: only there because another host jumps to it. */
  implied?: boolean;
}

export interface SshConfigProxy {
  type: "socks4" | "socks5" | "http";
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface SshConfig {
  hosts: SshConfigHost[];
  warnings: SshConfigWarning[];
}

interface Setting {
  value: string;
  /** The line as written. */
  line: string;
}

interface Block {
  /** Undefined applies to every host. */
  patterns?: string[];
  settings: [string, Setting][];
}

const MAX_INCLUDE_DEPTH = 8;
const MAX_LINES = 50_000;
const MAX_IMPLIED = 500;
/** Longer setting lines and host names are not ones ssh could use. */
const MAX_LINE_LENGTH = 4096;
const MAX_NAME_LENGTH = 255;
/** Patterns with a wildcard are checked against every host. */
const MAX_WILDCARDS = 1000;

/** Splits arguments on spaces, honouring quotes. A bare "#" ends the line. */
export function words(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote = "";
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\" && /["'\\ ]/.test(text[i + 1] ?? "")) {
      current += text[++i];
      started = true;
    } else if (quote) {
      if (char === quote) quote = "";
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) out.push(current);
      current = "";
      started = false;
    } else if (char === "#" && !started) {
      break;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) out.push(current);
  return out;
}

const isWildcard = (pattern: string) => /[*?]/.test(pattern);

/** `*` and `?` as ssh reads them, in time that a pattern can't blow up. */
function wildcard(pattern: string, value: string): boolean {
  if (pattern.length > MAX_NAME_LENGTH || value.length > MAX_NAME_LENGTH) {
    return false;
  }
  let p = 0;
  let v = 0;
  let star = -1;
  let resume = 0;
  while (v < value.length) {
    if (pattern[p] === "*") {
      star = p++;
      resume = v;
    } else if (pattern[p] === "?" || pattern[p] === value[v]) {
      p++;
      v++;
    } else if (star >= 0) {
      p = star + 1;
      v = ++resume;
    } else {
      return false;
    }
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

function baseName(path: string): string {
  return path.slice(
    Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
  );
}

/** The blocks of a file, with picked Include files read in place. */
function readBlocks(
  content: string,
  files: SshConfigFile[],
  warnings: SshConfigWarning[],
): Block[] {
  const blocks: Block[] = [{ settings: [] }];
  let lines = 0;
  let current: Block | null = blocks[0];

  const open = (block: Block) => {
    blocks.push(block);
    current = block;
  };

  const read = (text: string, seen: Set<SshConfigFile>, depth: number) => {
    for (const rawLine of text.split("\n")) {
      if (++lines > MAX_LINES) return;
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const match = /^([^\s=]+)(?:\s*=\s*|\s+)(.+)$/s.exec(line);
      if (!match) continue;
      const key = match[1].toLowerCase();
      const listsNames = key === "host" || key === "include";
      if (!listsNames && line.length > MAX_LINE_LENGTH) continue;
      const rest = match[2];

      if (key === "host") {
        open({ patterns: words(rest), settings: [] });
      } else if (key === "match") {
        const args = words(rest);
        if (args.length === 1 && args[0].toLowerCase() === "all") {
          open({ settings: [] });
        } else {
          // Its conditions can't be evaluated here, so nothing is applied.
          warnings.push({ name: line, code: "match" });
          current = null;
        }
      } else if (key === "include") {
        if (!current) continue;
        for (const pattern of words(rest)) {
          const wanted = baseName(pattern);
          const found = files.filter(
            (file) => !seen.has(file) && wildcard(wanted, baseName(file.name)),
          );
          if (!found.length || depth >= MAX_INCLUDE_DEPTH) {
            warnings.push({ name: pattern, code: "include" });
            continue;
          }
          const context: Block = current;
          for (const file of found) {
            read(file.content, new Set([...seen, file]), depth + 1);
            // Lines after the Include belong to the block it sits in.
            open({ patterns: context.patterns, settings: [] });
          }
        }
      } else if (current) {
        const value =
          key === "proxycommand"
            ? rest
            : FORWARDS[key]
              ? words(rest).join(" ")
              : (words(rest)[0] ?? "");
        if (value) current.settings.push([key, { value, line }]);
      }
    }
  };

  const main = files.filter((file) => file.content === content);
  read(content, new Set(main), 0);
  return blocks;
}

const FORWARDS: Record<string, PortForward["mode"]> = {
  localforward: "local",
  remoteforward: "remote",
  dynamicforward: "dynamic",
};

const KEYWORDS = new Set([
  "hostname",
  "user",
  "port",
  "identityfile",
  "forwardagent",
  "serveraliveinterval",
  "serveralivecountmax",
  "addressfamily",
  "proxy",
]);

/** The blocks under one Host line, or under none. */
interface Group {
  /** The first value of each keyword, and where in the file it was. */
  first: Map<string, Setting & { order: number }>;
  wildcards: string[];
  excluded: Set<string>;
  excludedWildcards: string[];
}

/**
 * Looks up each keyword's first value among the blocks that apply to an alias,
 * without reading the whole file again for every host.
 */
function indexSettings(
  blocks: Block[],
): (alias: string) => Map<string, Setting> {
  const everywhere: Group[] = [];
  const byName = new Map<string, Group[]>();
  const withWildcard: Group[] = [];
  const groups = new Map<string[], Group>();
  let wildcards = 0;
  let order = 0;

  const groupFor = (patterns: string[] | undefined): Group => {
    const known = patterns ? groups.get(patterns) : everywhere[0];
    if (known) return known;
    const group: Group = {
      first: new Map(),
      wildcards: [],
      excluded: new Set(),
      excludedWildcards: [],
    };
    if (!patterns) {
      everywhere.push(group);
      return group;
    }
    groups.set(patterns, group);
    for (const written of patterns) {
      const negated = written.startsWith("!");
      const pattern = negated ? written.slice(1) : written;
      if (isWildcard(pattern)) {
        if (++wildcards > MAX_WILDCARDS) continue;
        (negated ? group.excludedWildcards : group.wildcards).push(pattern);
      } else if (negated) {
        group.excluded.add(pattern);
      } else {
        const named = byName.get(pattern);
        if (!named) byName.set(pattern, [group]);
        else if (named[named.length - 1] !== group) named.push(group);
      }
    }
    if (group.wildcards.length) withWildcard.push(group);
    return group;
  };

  for (const block of blocks) {
    const group = groupFor(block.patterns);
    for (const [key, setting] of block.settings) {
      // Whichever of the two comes first is the one ssh uses.
      let name = key === "proxyjump" || key === "proxycommand" ? "proxy" : key;
      // ssh takes every forward, so each different one is kept.
      if (FORWARDS[key]) name = `${key} ${setting.value}`;
      order++;
      if ((KEYWORDS.has(name) || FORWARDS[key]) && !group.first.has(name)) {
        group.first.set(name, { ...setting, order });
      }
    }
  }

  return (alias) => {
    const applies = new Set(byName.get(alias));
    for (const group of withWildcard) {
      if (group.wildcards.some((pattern) => wildcard(pattern, alias))) {
        applies.add(group);
      }
    }
    const found = new Map<string, Setting & { order: number }>();
    for (const group of [...everywhere, ...applies]) {
      if (
        group.excluded.has(alias) ||
        group.excludedWildcards.some((pattern) => wildcard(pattern, alias))
      ) {
        continue;
      }
      for (const [name, setting] of group.first) {
        const best = found.get(name);
        if (!best || setting.order < best.order) found.set(name, setting);
      }
    }
    return found;
  };
}

function portNumber(value: unknown): number | undefined {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined;
}

/** "[user@]host[:port]" or "ssh://[user@]host[:port]". */
function parseHop(token: string): SshConfigHop | null {
  const text = token
    .trim()
    .replace(/^ssh:\/\//i, "")
    .replace(/\/$/, "");
  const at = text.lastIndexOf("@");
  const user = at > 0 ? text.slice(0, at) : undefined;
  let host = text.slice(at + 1);
  let port: number | undefined;
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(host);
  if (bracketed) {
    host = bracketed[1];
    port = portNumber(bracketed[2]);
  } else if (host.indexOf(":") === host.lastIndexOf(":")) {
    const colon = host.indexOf(":");
    if (colon >= 0) {
      port = portNumber(host.slice(colon + 1));
      if (port === undefined) return null;
      host = host.slice(0, colon);
    }
  }
  if (!/^[A-Za-z0-9._:-]+$/.test(host) || host.startsWith("-")) return null;
  if (user?.includes("%")) return null;
  return { host, ...(user ? { user } : {}), ...(port ? { port } : {}) };
}

/** A ProxyJump value. Null when a hop can't be read. */
export function parseJumpList(value: string): SshConfigHop[] | null {
  if (value.trim().toLowerCase() === "none") return [];
  const hops: SshConfigHop[] = [];
  for (const token of value.split(",")) {
    const hop = parseHop(token);
    if (!hop) return null;
    hops.push(hop);
  }
  return hops;
}

const SSH_FLAGS = "46AaCfGgKkMNnqsTtVvXxYy";
const SSH_OPTIONS_WITH_VALUE = "BbcDEeFIiJLlmOoPpQRSWw";
const NESTING_OPTIONS = [
  "proxycommand",
  "localcommand",
  "remotecommand",
  "permitlocalcommand",
  "match",
  "include",
];

/** Anything a shell would act on means the line is more than a plain jump. */
function hasShellSyntax(command: string): boolean {
  const unquoted = command.replace(/'[^']*'|"[^"$`\\]*"/g, "");
  return /[;&|<>$`()\n]/.test(unquoted);
}

/** "nc %h %p" and its relatives, run on the jump host. */
function isNetcat(command: string[]): boolean {
  const [program, ...args] = command.length === 1 ? words(command[0]) : command;
  if (!/^(?:\/(?:usr\/)?bin\/)?(?:nc|ncat|netcat)$/.test(program ?? "")) {
    return false;
  }
  while (args[0] === "-q" || args[0] === "-w") {
    if (!/^\d+$/.test(args[1] ?? "")) return false;
    args.splice(0, 2);
  }
  return args.join(" ") === "%h %p";
}

/** What the options of an ssh command say about the hop it makes. */
interface HopOptions {
  own: Partial<SshConfigHop>;
  /** From -J: the jumps in front of it. */
  before: SshConfigHop[];
  /** -W %h:%p, so nothing has to run on the hop. */
  forwards: boolean;
}

/** One "-o Key=value". False when the command can't be read as a jump. */
function readSshOption(options: HopOptions, text: string): boolean {
  const match = /^\s*([^\s=]+)(?:\s*=\s*|\s+)(.*)$/s.exec(text);
  if (!match) return false;
  const key = match[1].toLowerCase();
  const { own } = options;
  if (NESTING_OPTIONS.includes(key) || key === "hostname") return false;
  if (key === "user") own.user ??= match[2];
  if (key === "port") own.port ??= portNumber(match[2]);
  if (key === "identityfile") own.identityFile ??= match[2];
  return key === "proxyjump" ? readSshFlag(options, "J", match[2]) : true;
}

/** One flag with a value. False when the command can't be read as a jump. */
function readSshFlag(
  options: HopOptions,
  flag: string,
  value: string,
): boolean {
  const { own } = options;
  switch (flag) {
    case "W":
      options.forwards = value === "%h:%p" || value === "[%h]:%p";
      return options.forwards;
    case "F":
      return value === "none" || value === "/dev/null";
    case "p":
      own.port ??= portNumber(value);
      return true;
    case "l":
      own.user ??= value;
      return true;
    case "i":
      own.identityFile ??= value;
      return true;
    case "J": {
      const hops = parseJumpList(value);
      if (hops) options.before.push(...hops);
      return !!hops;
    }
    case "o":
      return readSshOption(options, value);
    default:
      return true;
  }
}

/** Reads the flags of an ssh command. Null when one can't be a plain jump. */
function readSshArguments(args: string[]) {
  const options: HopOptions = { own: {}, before: [], forwards: false };
  let destination: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") continue;
    if (!arg.startsWith("-") || arg.length === 1) {
      if (destination !== undefined) {
        return { ...options, destination, remote: args.slice(i) };
      }
      destination = arg;
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      if (SSH_FLAGS.includes(arg[j])) continue;
      if (!SSH_OPTIONS_WITH_VALUE.includes(arg[j])) return null;
      const value = arg.slice(j + 1) || args[++i];
      if (value === undefined || !readSshFlag(options, arg[j], value)) {
        return null;
      }
      break;
    }
  }
  return { ...options, destination, remote: [] };
}

/**
 * The jumps behind "ssh -W %h:%p jump" and "ssh jump nc %h %p". Null for
 * anything else. The command is only read, never run.
 */
export function proxyCommandHops(command: string): SshConfigHop[] | null {
  if (command.trim().toLowerCase() === "none") return [];
  if (hasShellSyntax(command)) return null;
  const args = words(command);
  if (args[0] === "exec") args.shift();
  if (!/^(?:.*[/\\])?ssh(?:\.exe)?$/i.test(args.shift() ?? "")) return null;

  const read = readSshArguments(args);
  if (!read?.destination) return null;
  const { own, before, forwards, remote } = read;
  if (forwards ? remote.length > 0 : !isNetcat(remote)) return null;
  const hop = parseHop(read.destination);
  if (!hop || own.user?.includes("%")) return null;
  return [
    ...before,
    {
      ...hop,
      ...(own.user && !hop.user ? { user: own.user } : {}),
      ...(own.port && !hop.port ? { port: own.port } : {}),
      ...(own.identityFile ? { identityFile: own.identityFile } : {}),
    },
  ];
}

type ProxyType = SshConfigProxy["type"];

/** "[user@]host:port", with an IPv6 address in brackets. */
function proxyAddress(
  type: ProxyType | undefined,
  value: string | undefined,
  login: string | undefined,
): SshConfigProxy | null {
  const match = /^(?:([^@]+)@)?(?:\[([^\]]+)\]|([^:@[\]]+)):(\d+)$/.exec(
    value ?? "",
  );
  const port = portNumber(match?.[4]);
  if (!type || !match || !port) return null;
  const [username, ...rest] = (login ?? match[1] ?? "").split(":");
  const password = rest.join(":");
  return {
    type,
    host: match[2] ?? match[3],
    port,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
  };
}

/** Options and their values, or null when one of them is not known. */
function readOptions(
  args: string[],
  known: string[],
): Map<string, string> | null {
  const out = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    if (!known.includes(args[i]) || args[i + 1] === undefined) return null;
    out.set(args[i], args[i + 1]);
  }
  return out;
}

const NC_TYPES: Record<string, ProxyType> = {
  "4": "socks4",
  "5": "socks5",
  connect: "http",
};

const NCAT_TYPES: Record<string, ProxyType> = {
  socks4: "socks4",
  socks5: "socks5",
  http: "http",
};

/** The programs a ProxyCommand reaches a proxy with. */
const PROXY_PROGRAMS: Record<
  string,
  (args: string[]) => SshConfigProxy | null
> = {
  nc: (args) => {
    const found = readOptions(args, ["-X", "-x", "-P", "-w"]);
    return (
      found &&
      proxyAddress(
        NC_TYPES[found.get("-X") ?? "5"],
        found.get("-x"),
        found.get("-P"),
      )
    );
  },
  ncat: (args) => {
    const found = readOptions(args, [
      "--proxy",
      "--proxy-type",
      "--proxy-auth",
    ]);
    return (
      found &&
      proxyAddress(
        NCAT_TYPES[found.get("--proxy-type") ?? "http"],
        found.get("--proxy"),
        found.get("--proxy-auth"),
      )
    );
  },
  connect: (args) => {
    const version = args[0] === "-4" || args[0] === "-5" ? args.shift() : "-5";
    const found = readOptions(args, ["-S", "-H"]);
    if (!found || found.size !== 1) return null;
    const socks = version === "-4" ? "socks4" : "socks5";
    return found.has("-S")
      ? proxyAddress(socks, found.get("-S"), undefined)
      : proxyAddress("http", found.get("-H"), undefined);
  },
  corkscrew: ([host, port, ...rest]) =>
    rest.length ? null : proxyAddress("http", `${host}:${port}`, undefined),
};

/**
 * The proxy of a ProxyCommand like "nc -X 5 -x host:1080 %h %p", or null when
 * the command does something else.
 */
export function proxyCommandProxy(command: string): SshConfigProxy | null {
  if (hasShellSyntax(command)) return null;
  const args = words(command);
  if (args[0] === "exec") args.shift();
  if (args.splice(-2).join(" ") !== "%h %p") return null;
  const program = (args.shift() ?? "")
    .replace(/^.*[/\\]/, "")
    .replace(/\.exe$/i, "")
    .replace(/^netcat$/, "nc")
    .replace(/^connect-proxy$/, "connect");
  return Object.hasOwn(PROXY_PROGRAMS, program)
    ? PROXY_PROGRAMS[program](args)
    : null;
}

type Draft = Omit<SshConfigHost, "hops">;

function draft(
  settings: Map<string, Setting>,
  name: string,
  aliases: string[],
  hostname: string,
): Draft {
  const value = (key: string) => settings.get(key)?.value;
  const seconds = (key: string) => {
    const n = Number(value(key));
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  const forward = value("forwardagent")?.toLowerCase();
  const out: Draft = { name, aliases, hostname };
  if (value("user")) out.user = value("user");
  const port = portNumber(value("port"));
  if (port) out.port = port;
  if (value("identityfile")) out.identityFile = value("identityfile");
  if (forward === "yes") out.forwardAgent = true;
  const interval = seconds("serveraliveinterval");
  if (interval) out.serverAliveInterval = interval;
  const count = seconds("serveralivecountmax");
  if (count) out.serverAliveCountMax = count;
  const family = value("addressfamily")?.toLowerCase();
  if (family === "inet") out.ipFamily = "ipv4";
  if (family === "inet6") out.ipFamily = "ipv6";
  addForwards(out, settings);
  return out;
}

function addForwards(out: Draft, settings: Map<string, Setting>): void {
  for (const [name, setting] of settings) {
    const mode = FORWARDS[name.split(" ", 1)[0]];
    if (!mode) continue;
    const [listen = "", target] = setting.value.split(" ");
    const forward = portForward(mode, listen, target);
    if (forward) (out.forwards ??= []).push(forward);
    else (out.unreadForwards ??= []).push(setting.line);
  }
}

function expandHostName(value: string, alias: string): string {
  return value.replace(/%([h%])/g, (_, token) => (token === "h" ? alias : "%"));
}

export function parseSshConfig(
  content: string,
  files: SshConfigFile[] = [],
): SshConfig {
  const warnings: SshConfigWarning[] = [];
  const blocks = readBlocks(content, files, warnings);
  const settingsFor = indexSettings(blocks);

  const drafts: Draft[] = [];
  const proxies: (Setting | undefined)[] = [];
  const byAlias = new Map<string, number>();
  const withoutHostName = new Set<string>();

  for (const block of blocks) {
    // Names on one Host line are one host unless other blocks tell them apart.
    const onThisLine = new Map<string, number>();
    for (const alias of block.patterns ?? []) {
      if (!alias || /[*?!]/.test(alias) || byAlias.has(alias)) continue;
      if (alias.length > MAX_NAME_LENGTH) continue;
      const settings = settingsFor(alias);
      const hostname = settings.get("hostname")?.value;
      if (!hostname) {
        withoutHostName.add(alias);
        continue;
      }
      const found = draft(settings, alias, [], expandHostName(hostname, alias));
      const proxy = settings.get("proxy");
      const same = JSON.stringify([{ ...found, name: "" }, proxy?.line ?? ""]);
      const index = onThisLine.get(same);
      if (index !== undefined) {
        drafts[index].aliases.push(alias);
        byAlias.set(alias, index);
        continue;
      }
      onThisLine.set(same, drafts.length);
      byAlias.set(alias, drafts.length);
      drafts.push(found);
      proxies.push(proxy);
    }
  }

  const implied = new Map<string, number>();
  const usedAsJump = new Set<string>();

  /** The host a jump names, added when the file has no Host for it. */
  const hostFor = (hop: SshConfigHop): number | null => {
    usedAsJump.add(hop.host);
    const declared = byAlias.get(hop.host);
    if (declared !== undefined) return declared;
    const settings = settingsFor(hop.host);
    const hostname = expandHostName(
      settings.get("hostname")?.value ?? hop.host,
      hop.host,
    );
    const sameAddress = drafts.findIndex(
      (host) =>
        !host.implied &&
        host.hostname === hostname &&
        (!hop.user || host.user === hop.user) &&
        (!hop.port || (host.port ?? 22) === hop.port),
    );
    if (sameAddress >= 0) return sameAddress;

    const base = draft(settings, hop.host, [], hostname);
    if (hop.user) base.user = hop.user;
    if (hop.port) base.port = hop.port;
    if (hop.identityFile) base.identityFile = hop.identityFile;
    const key = `${base.user ?? ""}@${hostname}:${base.port ?? 22}`;
    const known = implied.get(key);
    if (known !== undefined) return known;
    if (implied.size >= MAX_IMPLIED) return null;
    if (drafts.some((host) => host.name === base.name) && base.user) {
      base.name = `${base.user}@${base.name}`;
    }
    implied.set(key, drafts.length);
    drafts.push({ ...base, implied: true });
    proxies.push(settings.get("proxy"));
    return drafts.length - 1;
  };

  const hosts: SshConfigHost[] = [];
  // hostFor appends implied hosts, which are then resolved the same way.
  for (let i = 0; i < drafts.length; i++) {
    const proxy = proxies[i];
    let hops: number[] = [];
    if (proxy) {
      const command = /^proxycommand/i.test(proxy.line);
      const list = command
        ? proxyCommandHops(proxy.value)
        : parseJumpList(proxy.value);
      const found = list?.map(hostFor);
      const through = command ? proxyCommandProxy(proxy.value) : null;
      if (found && found.every((index) => index !== null)) {
        hops = found as number[];
      } else if (through) {
        drafts[i].proxy = through;
      } else {
        warnings.push({
          name: drafts[i].name,
          code: command ? "proxyCommand" : "proxyJump",
          detail: proxy.line,
        });
      }
    }
    hosts.push({ ...drafts[i], hops });
  }

  for (const alias of withoutHostName) {
    if (!usedAsJump.has(alias)) {
      warnings.push({ name: alias, code: "noHostName" });
    }
  }

  return { hosts, warnings };
}

/** One SOCKS5 proxy has its own fields, the other kinds go in the chain. */
export function proxyColumns(proxy: SshConfigProxy): Record<string, unknown> {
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

/** The sshOptions of a row, only when the config sets one. */
export function sshConfigOptions(host: SshConfigHost): {
  sshOptions?: Record<string, unknown>;
} {
  const options = {
    ...(host.forwardAgent ? { agentForwarding: true } : {}),
    ...(host.serverAliveInterval
      ? { keepaliveInterval: host.serverAliveInterval }
      : {}),
    ...(host.serverAliveCountMax
      ? { keepaliveCountMax: host.serverAliveCountMax }
      : {}),
    ...(host.ipFamily ? { ipFamily: host.ipFamily } : {}),
  };
  return Object.keys(options).length ? { sshOptions: options } : {};
}
