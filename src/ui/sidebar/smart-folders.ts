import type { Host, HostFolder } from "@/types/ui-types";
import type { SmartFolder, SmartRule } from "@/types/smart-folders";
import type { HostSidebarFilterState } from "@/types/host-sidebar-preferences";
import { hostMatchesQuery } from "./tree/visible-rows";

/** Tree paths of smart folders, so no real folder path can collide. */
export const SMART_PATH = "__smart__:";

export function isSmartPath(path: string | undefined): boolean {
  return !!path && path.startsWith(SMART_PATH);
}

export interface SmartContext {
  authOf: (host: Host) => string | undefined;
  /** Protocol ids the host has on, "ssh" among them. */
  protocolsOf: (host: Host) => string[];
  /** Feature id to the host setting that switches it on. */
  switches: Record<string, string>;
  /** OS logo id of the host, or null. */
  osOf: (host: Host) => string | null;
  /** When the user last opened it, in ms. */
  lastUsedOf: (host: Host) => number | null;
  now: number;
}

const DAY_MS = 86_400_000;

const lower = (value: string) => value.toLowerCase();

function matchesRule(host: Host, rule: SmartRule, ctx: SmartContext): boolean {
  switch (rule.field) {
    case "tag": {
      const tags = (host.tags ?? []).map(lower);
      return rule.values.some((value) => tags.includes(lower(value)));
    }
    case "os": {
      const os = ctx.osOf(host);
      return !!os && rule.values.includes(os);
    }
    case "status":
      return rule.values.some(
        (value) =>
          (value === "online" && host.online) ||
          (value === "offline" && host.status === "offline") ||
          (value === "pinned" && !!host.pin),
      );
    case "protocol":
      return ctx
        .protocolsOf(host)
        .some((protocol) => rule.values.includes(protocol));
    case "auth":
      return rule.values.includes(ctx.authOf(host) ?? "");
    case "feature":
      return rule.values.some(
        (id) =>
          !!ctx.switches[id] &&
          host.pluginSettings?.[id]?.[ctx.switches[id]] === true,
      );
    case "text":
      return rule.values.some((value) => hostMatchesQuery(host, lower(value)));
    case "customField": {
      const name = lower(rule.name);
      const field = host.customFields?.find(
        (entry) => lower(entry.name) === name,
      );
      if (!field) return false;
      if (rule.values.length === 0) return true;
      const value = lower(field.value);
      return rule.values.some((wanted) => value.includes(lower(wanted)));
    }
    case "lastUsed": {
      const used = ctx.lastUsedOf(host);
      const recent = used !== null && ctx.now - used <= rule.days * DAY_MS;
      return rule.older ? !recent : recent;
    }
  }
}

export function hostMatchesSmart(
  host: Host,
  folder: SmartFolder["rules"],
  ctx: SmartContext,
): boolean {
  if (folder.rules.length === 0) return false;
  const test = (rule: SmartRule) => matchesRule(host, rule, ctx);
  return folder.match === "all"
    ? folder.rules.every(test)
    : folder.rules.some(test);
}

// The same copy for the same host, so an unchanged row is not drawn again.
const childless = new WeakMap<Host, Host>();

function withoutChildren(host: Host): Host {
  if (!host.childHosts?.length) return host;
  let copy = childless.get(host);
  if (!copy) {
    copy = { ...host, childHosts: undefined };
    childless.set(host, copy);
  }
  return copy;
}

/** Every host in the tree once, sub hosts included, as flat rows. */
export function flatHosts(
  children: (Host | HostFolder)[],
  out: Host[] = [],
): Host[] {
  for (const child of children) {
    if ("children" in child) {
      if (child.smartId === undefined) flatHosts(child.children, out);
    } else {
      out.push(withoutChildren(child));
      if (child.childHosts) flatHosts(child.childHosts, out);
    }
  }
  return out;
}

export function smartFolderNodes(
  hosts: Host[],
  folders: SmartFolder[],
  ctx: SmartContext,
): HostFolder[] {
  return folders.map((folder) => ({
    name: folder.name,
    path: `${SMART_PATH}${folder.syncId}`,
    smartId: folder.id,
    children: hosts.filter((host) => hostMatchesSmart(host, folder.rules, ctx)),
  }));
}

/** The sidebar filters that are on, plus any search, as smart folder rules. */
export function filtersToRules(
  filters: HostSidebarFilterState,
  query = "",
): SmartRule[] {
  const rules: SmartRule[] = [];
  const add = (
    field: "status" | "auth" | "protocol" | "feature" | "tag",
    values: string[],
  ) => {
    if (values.length > 0) rules.push({ field, values: [...values] });
  };
  add("status", filters.status);
  add("auth", filters.authType);
  add("protocol", filters.protocol);
  add("feature", filters.features);
  add("tag", filters.tags);
  if (query.trim()) rules.push({ field: "text", values: [query.trim()] });
  return rules;
}

/** Product names of the OS logo ids, which are not translated. */
export const OS_NAMES: Record<string, string> = {
  raspberrypi: "Raspberry Pi OS",
  proxmox: "Proxmox VE", // plugin-id-ok: OS logo id
  truenas: "TrueNAS",
  unraid: "Unraid",
  openwrt: "OpenWrt",
  pfsense: "pfSense",
  opnsense: "OPNsense",
  popos: "Pop!_OS",
  zorin: "Zorin OS",
  elementary: "elementary OS",
  mint: "Linux Mint",
  ubuntu: "Ubuntu",
  kali: "Kali Linux",
  deepin: "Deepin",
  debian: "Debian",
  qubes: "Qubes OS",
  fedora: "Fedora",
  alpine: "Alpine",
  rocky: "Rocky Linux",
  alma: "AlmaLinux",
  centos: "CentOS",
  redhat: "Red Hat",
  opensuse: "openSUSE",
  manjaro: "Manjaro",
  endeavouros: "EndeavourOS",
  arch: "Arch Linux",
  void: "Void Linux",
  solus: "Solus",
  slackware: "Slackware",
  nixos: "NixOS",
  gentoo: "Gentoo",
  freebsd: "FreeBSD",
  windows: "Windows",
  apple: "macOS",
};
