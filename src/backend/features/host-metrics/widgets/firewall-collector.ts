import type { ExecResult } from "../../../hosts/commands.js";
import type {
  FirewallMetrics,
  FirewallChain,
  FirewallRule,
} from "../../../../types/host-metrics/stats-widgets.js";

export const NO_FIREWALL: FirewallMetrics = {
  type: "none",
  status: "unknown",
  chains: [],
};

function parseIptablesRule(line: string): FirewallRule | null {
  if (!line.startsWith("-A ")) return null;

  const rule: FirewallRule = {
    chain: "",
    target: "",
    protocol: "all",
    source: "0.0.0.0/0",
    destination: "0.0.0.0/0",
  };

  const chainMatch = line.match(/^-A\s+(\S+)/);
  if (chainMatch) {
    rule.chain = chainMatch[1];
  }

  const targetMatch = line.match(/-j\s+(\S+)/);
  if (targetMatch) {
    rule.target = targetMatch[1];
  }

  const protocolMatch = line.match(/-p\s+(\S+)/);
  if (protocolMatch) {
    rule.protocol = protocolMatch[1];
  }

  const sourceMatch = line.match(/-s\s+(\S+)/);
  if (sourceMatch) {
    rule.source = sourceMatch[1];
  }

  const destMatch = line.match(/-d\s+(\S+)/);
  if (destMatch) {
    rule.destination = destMatch[1];
  }

  const dportMatch = line.match(/--dport\s+(\S+)/);
  if (dportMatch) {
    rule.dport = dportMatch[1];
  }

  const sportMatch = line.match(/--sport\s+(\S+)/);
  if (sportMatch) {
    rule.sport = sportMatch[1];
  }

  const stateMatch = line.match(/--state\s+(\S+)/);
  if (stateMatch) {
    rule.state = stateMatch[1];
  }

  const interfaceMatch = line.match(/-i\s+(\S+)/);
  if (interfaceMatch) {
    rule.interface = interfaceMatch[1];
  }

  return rule;
}

function parseIptablesOutput(output: string): FirewallChain[] {
  const chains: Map<string, FirewallChain> = new Map();
  const lines = output.split("\n");

  for (const line of lines) {
    const trimmed = line.trim();

    const policyMatch = trimmed.match(/^:(\S+)\s+(\S+)/);
    if (policyMatch) {
      const [, chainName, policy] = policyMatch;
      chains.set(chainName, {
        name: chainName,
        policy: policy,
        rules: [],
      });
      continue;
    }

    const rule = parseIptablesRule(trimmed);
    if (rule) {
      let chain = chains.get(rule.chain);
      if (!chain) {
        chain = {
          name: rule.chain,
          policy: "ACCEPT",
          rules: [],
        };
        chains.set(rule.chain, chain);
      }
      chain.rules.push(rule);
    }
  }

  return Array.from(chains.values());
}

function parseNftablesOutput(output: string): FirewallChain[] {
  const chains: FirewallChain[] = [];
  let currentChain: FirewallChain | null = null;

  const lines = output.split("\n");

  for (const line of lines) {
    const trimmed = line.trim();

    const chainMatch = trimmed.match(/^chain\s+(\S+)\s*\{/);
    if (chainMatch) {
      if (currentChain) {
        chains.push(currentChain);
      }
      currentChain = {
        name: chainMatch[1].toUpperCase(),
        policy: "ACCEPT",
        rules: [],
      };
      continue;
    }

    if (currentChain && /^(type|policy)\s/.test(trimmed)) {
      const policyMatch = trimmed.match(/\bpolicy\s+(\w+)\s*;/);
      if (policyMatch) {
        currentChain.policy = policyMatch[1].toUpperCase();
      }
      continue;
    }

    if (currentChain && trimmed && !trimmed.startsWith("}")) {
      const rule: FirewallRule = {
        chain: currentChain.name,
        target: "",
        protocol: "all",
        source: "0.0.0.0/0",
        destination: "0.0.0.0/0",
      };

      if (trimmed.includes("accept")) rule.target = "ACCEPT";
      else if (trimmed.includes("drop")) rule.target = "DROP";
      else if (trimmed.includes("reject")) rule.target = "REJECT";

      const tcpMatch = trimmed.match(/tcp\s+dport\s+(\S+)/);
      if (tcpMatch) {
        rule.protocol = "tcp";
        rule.dport = tcpMatch[1];
      }

      const udpMatch = trimmed.match(/udp\s+dport\s+(\S+)/);
      if (udpMatch) {
        rule.protocol = "udp";
        rule.dport = udpMatch[1];
      }

      const saddrMatch = trimmed.match(/saddr\s+(\S+)/);
      if (saddrMatch) {
        rule.source = saddrMatch[1];
      }

      const daddrMatch = trimmed.match(/daddr\s+(\S+)/);
      if (daddrMatch) {
        rule.destination = daddrMatch[1];
      }

      const iifMatch = trimmed.match(/iif\s+"?(\S+)"?/);
      if (iifMatch) {
        rule.interface = iifMatch[1].replace(/"/g, "");
      }

      const ctStateMatch = trimmed.match(/ct\s+state\s+(\S+)/);
      if (ctStateMatch) {
        rule.state = ctStateMatch[1].toUpperCase();
      }

      if (rule.target) {
        currentChain.rules.push(rule);
      }
    }

    if (trimmed === "}") {
      if (currentChain) {
        chains.push(currentChain);
        currentChain = null;
      }
    }
  }

  if (currentChain) {
    chains.push(currentChain);
  }

  return chains;
}

/** Parses `ufw status verbose`. */
export function parseUfwStatus(output: string): FirewallMetrics | null {
  const lines = output.split("\n").map((line) => line.trimEnd());
  const statusLine = lines.find((line) => line.startsWith("Status:"));
  if (!statusLine) return null;
  if (!/^Status: (active|inactive)\s*$/.test(statusLine)) return null;
  const active = statusLine.trim() === "Status: active";

  const defaults = lines.find((line) => line.startsWith("Default:")) ?? "";
  const policyFor = (direction: string) =>
    new RegExp(`(\\w+) \\(${direction}\\)`, "i")
      .exec(defaults)?.[1]
      ?.toUpperCase() ?? "-";
  const input: FirewallChain = {
    name: "INPUT",
    policy: policyFor("incoming"),
    rules: [],
  };
  const output_: FirewallChain = {
    name: "OUTPUT",
    policy: policyFor("outgoing"),
    rules: [],
  };

  const header = lines.findIndex((line) => /^--\s+------/.test(line));
  for (const line of header === -1 ? [] : lines.slice(header + 1)) {
    const [to, action, from] = line.trim().split(/\s{2,}/);
    if (!to || !action || !from) continue;
    const [target, direction] = action.split(/\s+/);
    const [port, protocol] = to.replace(/\s*\(v6\)$/, "").split("/");
    const anyAddress = /\(v6\)/.test(to + from) ? "::/0" : "0.0.0.0/0";
    const anywhere = (value: string) =>
      /^anywhere/i.test(value) ? anyAddress : value;
    const rule: FirewallRule = {
      chain: direction === "OUT" ? "OUTPUT" : "INPUT",
      target: target.toUpperCase(),
      protocol: protocol || "all",
      source: anywhere(from),
      destination: anyAddress,
      ...(/^[\d,:]+$/.test(port) ? { dport: port } : { extra: to }),
    };
    (rule.chain === "OUTPUT" ? output_ : input).rules.push(rule);
  }

  return {
    type: "ufw",
    status: active ? "active" : "inactive",
    chains: active ? [input, output_] : [],
  };
}

/** What one firewall tool printed, or null when the host lacks it. */
export type FirewallReader = (
  tool: "firewall-cmd" | "ufw" | "iptables-save" | "ip6tables-save" | "nft",
  acceptedCodes?: number[],
) => ExecResult | null;

/** The reader over a sample's sections. The pass with sudo comes first. */
function sectionReader(text: Record<string, string>): FirewallReader {
  return (tool, acceptedCodes = [0]) => {
    let failed = false;
    for (const pass of ["R", ""]) {
      const stdout = text[`FW${pass}:${tool}`];
      if (stdout === undefined) continue;
      const [code, ...stderr] = (text[`FW${pass}E:${tool}`] ?? "").split("\n");
      if (code && acceptedCodes.includes(Number(code)))
        return { stdout, stderr: stderr.join("\n"), code: Number(code) };
      failed = true;
    }
    if (failed) throw new Error(`Cannot read ${tool}`);
    return null;
  };
}

function hasPolicy(chains: FirewallChain[]): boolean {
  return chains.some(
    (c) => c.rules.length > 0 || !["ACCEPT", "-"].includes(c.policy),
  );
}

function refuseFirewalld(readFirewall: FirewallReader): void {
  const firewalld = readFirewall("firewall-cmd", [0, 252]);
  if (!firewalld) return;
  if (firewalld.code === 0 && firewalld.stdout.trim() === "running")
    throw new Error(
      "firewalld is running; manage rules with firewalld, not its underlying iptables/nftables backend",
    );
  if (firewalld.code !== 252 || firewalld.stdout.trim() !== "not running")
    throw new Error(
      "Cannot determine firewalld state; firewall detection stopped",
    );
}

function readUfw(readFirewall: FirewallReader): FirewallMetrics | null {
  const result = readFirewall("ufw");
  if (!result) return null;
  const ufw = parseUfwStatus(result.stdout);
  if (!ufw)
    throw new Error("Cannot parse UFW status; firewall detection stopped");
  return ufw;
}

const SAVE_TABLE = /^\*(\w+)[ \t]*\n((?:(?!\*|COMMIT).*\n)*)COMMIT[ \t]*$/gm;

function dataLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function isRuleLine(line: string): boolean {
  return (
    /^:\S+\s+(ACCEPT|DROP|-)\s+\[\d+:\d+\]$/.test(line) ||
    /^-A\s+\S+\s+/.test(line)
  );
}

interface SavedRules {
  present: boolean;
  text: string;
  tables: Array<{ name: string; body: string }>;
}

/** An `iptables-save` or `ip6tables-save`, only when all of it can be read. */
function readSaved(
  readFirewall: FirewallReader,
  tool: "iptables-save" | "ip6tables-save",
  label: "iptables" | "ip6tables",
): SavedRules {
  const result = readFirewall(tool);
  const text = (result?.stdout ?? "").replace(/\r/g, "");
  const tables = [...text.matchAll(SAVE_TABLE)].map(([, name, body]) => ({
    name,
    body,
  }));
  const unparseable =
    !!result &&
    (!!result.stderr.trim() ||
      dataLines(text.replace(SAVE_TABLE, "")).length > 0 ||
      tables.some(({ body }) =>
        dataLines(body).some((line) => !isRuleLine(line)),
      ));
  if (unparseable)
    throw new Error(
      `Cannot parse complete ${label} rules; firewall detection stopped`,
    );
  return { present: !!result, text, tables };
}

function balancedBraces(nft: string): boolean {
  const syntax = nft
    .replace(/\\.|"(?:\\.|[^"\\])*"/g, (part) =>
      part.startsWith('"') ? '""' : part,
    )
    .replace(/#.*$/gm, "");
  let depth = 0;
  for (const char of syntax) {
    if (char === "{") depth++;
    if (char === "}" && --depth < 0) return false;
  }
  return depth === 0;
}

interface NftRules {
  present: boolean;
  text: string;
  tables: Array<{ family: string; name: string }>;
  warnings: string[];
}

function readNft(readFirewall: FirewallReader): NftRules {
  const result = readFirewall("nft");
  const text = result?.stdout ?? "";
  const tables = [
    ...text.matchAll(/^table\s+(\S+)\s+("(?:\\.|[^"\\])*"|[^\s{]+)\s*\{/gm),
  ].map(([, family, name]) => ({ family, name }));
  if (text.trim() && (!tables.length || !balancedBraces(text)))
    throw new Error("Cannot parse nftables rules; firewall detection stopped");
  return {
    present: !!result,
    text,
    tables,
    warnings: result?.stderr.trim().split("\n").filter(Boolean) ?? [],
  };
}

/**
 * Whether the nft ruleset is only what iptables-nft wrote. Modern versions do
 * not always print the warning that says so, so the proof is: nf_tables
 * headers plus every nft table being an ip or ip6 table that iptables(6)-save
 * also lists. inet, bridge and arp tables stay ambiguous.
 */
function isIptablesNft(
  nft: NftRules,
  ip4: SavedRules,
  ip6: SavedRules,
): boolean {
  const listed = (family: string, name: string) =>
    (family === "ip" ? ip4.tables : family === "ip6" ? ip6.tables : []).some(
      (table) => table.name === name,
    );
  return (
    nft.tables.length > 0 &&
    ip4.tables.length + ip6.tables.length > 0 &&
    [ip4, ip6].every(
      ({ tables, text }) => !tables.length || /\(nf_tables\)/.test(text),
    ) &&
    nft.tables.every(({ family, name }) => listed(family, name))
  );
}

/** Throws when the warnings of `nft` leave the owner of a table open. */
function checkNftWarnings(nft: NftRules, compat: boolean): void {
  if (!nft.warnings.length) return;
  const expected = (line: string) =>
    nft.tables.some(
      ({ family, name }) =>
        line.trim() ===
        `# Warning: table ${family} ${name} is managed by iptables-nft, do not touch!`,
    );
  if (!compat || !nft.warnings.every(expected))
    throw new Error(
      "Cannot establish nftables ownership; firewall detection stopped",
    );
}

/**
 * Works out which firewall the host uses. Throws when the output is not
 * complete or could mean two things.
 */
export function detectFirewall(readFirewall: FirewallReader): FirewallMetrics {
  refuseFirewalld(readFirewall);
  const ufw = readUfw(readFirewall);
  if (ufw?.status === "active") return ufw;

  const ip4 = readSaved(readFirewall, "iptables-save", "iptables");
  // IPv6 rules can be owned by a different backend than IPv4 and are invisible to nft when legacy.
  const ip6 = readSaved(readFirewall, "ip6tables-save", "ip6tables");
  const nft = readNft(readFirewall);
  if (
    /\bufw6?[-_]|\bfirewalld\b/i.test(
      ip4.text + "\n" + ip6.text + "\n" + nft.text,
    )
  )
    throw new Error(
      "Raw rules still contain UFW/firewalld ownership markers; resolve the manager state on the host before making changes",
    );

  const filter = ip4.tables.find(({ name }) => name === "filter")?.body ?? "";
  const ipActive = [...ip4.tables, ...ip6.tables].some(({ body }) =>
    hasPolicy(parseIptablesOutput(body)),
  );
  const compat = isIptablesNft(nft, ip4, ip6);
  checkNftWarnings(nft, compat);
  if (ipActive && nft.tables.length && !compat)
    throw new Error(
      "Mixed or ambiguous iptables/nftables policy; manage rules on the host",
    );

  if (ufw && !filter && !ipActive && !nft.tables.length) return ufw;
  if (
    (ip4.present || ip6.present) &&
    (ipActive || compat || !nft.tables.length)
  ) {
    return {
      type: "iptables",
      status: ipActive ? "active" : "inactive",
      chains: parseIptablesOutput(filter).filter((c) =>
        ["INPUT", "OUTPUT", "FORWARD"].includes(c.name),
      ),
    };
  }
  if (nft.present) {
    const chains = parseNftablesOutput(nft.text);
    return {
      type: "nftables",
      status: hasPolicy(chains) ? "active" : "inactive",
      chains,
    };
  }
  return ufw ?? NO_FIREWALL;
}

/** The firewall sections of a sample. In doubt it says none. */
export function readFirewallMetrics(
  text: Record<string, string>,
): FirewallMetrics {
  try {
    return detectFirewall(sectionReader(text));
  } catch {
    return NO_FIREWALL;
  }
}
