/** Reads what the check script printed. */
import { sampleSections } from "../../../hosts/scripts/index.js";
import type {
  UpdateManager,
  UpdatePackage,
} from "../../../../types/host-metrics/upkeep.js";

export interface ParsedCheck {
  /** Null when the host has no package manager Termix can update. */
  manager: UpdateManager | null;
  /** The system is updated as one image, which this can't do. */
  image: boolean;
  packages: UpdatePackage[];
  /** Null when this host can't pick out its security updates. */
  security: UpdatePackage[] | null;
  /** Updates the package manager leaves out on its own. */
  held: number;
  bootId: string;
  error: string | null;
  warning: string | null;
}

/** Enough for any real host, and keeps the answer small. */
const MAX_PACKAGES = 3000;

const KERNEL_RE =
  /^(linux-image|linux-modules|linux-generic|linux-(lts|zen|hardened|virt|rpi|cachyos)$|linux$|kernel(-core|-default|-uek.*|-rt|-ml|-lt)?$|(pve|proxmox)-kernel|raspberrypi-kernel|FreeBSD-kernel)/i;

export function isKernel(name: string): boolean {
  return (
    KERNEL_RE.test(name.replace(/\.[a-z0-9_]+$/i, "")) || KERNEL_RE.test(name)
  );
}

function lines(text: string | undefined): string[] {
  return (text ?? "").split("\n").map((line) => line.trimEnd());
}

function item(
  name: string,
  from: string | null | undefined,
  to: string,
): UpdatePackage {
  return { name, from: from || null, to };
}

/** `Inst curl [7.88.1-10] (7.88.1-10+deb12u5 Debian:12.5/stable [amd64])` */
function apt(text: string | undefined): UpdatePackage[] {
  return lines(text).flatMap((line) => {
    const found = /^Inst (\S+) (?:\[([^\]]+)\] )?\((\S+) /.exec(line);
    return found ? [item(found[1], found[2], found[3])] : [];
  });
}

/** The names under "kept back" and "deferred due to phasing". */
function aptHeld(text: string | undefined): number {
  let inside = false;
  let count = 0;
  for (const line of lines(text)) {
    if (/kept back|deferred due to phasing/.test(line)) inside = true;
    else if (inside && line.startsWith("  "))
      count += line.trim().split(/\s+/).length;
    else inside = false;
  }
  return count;
}

/**
 * `name.arch  version  repository`. An old yum breaks a long name onto its
 * own line. What a package replaces is listed again at the end.
 */
function dnf(text: string | undefined, installed: Map<string, string>) {
  const out: UpdatePackage[] = [];
  let name = "";
  for (const line of lines(text)) {
    if (/^(Obsoleting|Security:)/.test(line)) break;
    const words = line.trim().split(/\s+/);
    if (words.length === 1 && /^\S+\.[a-z]\w+$/.test(line)) {
      name = line;
      continue;
    }
    if (name && /^\s/.test(line)) words.unshift(name);
    name = "";
    if (words.length !== 3 || !/.\.[a-z]\w+$/.test(words[0])) continue;
    if (!/^\d/.test(words[1])) continue;
    out.push(item(words[0], installed.get(words[0]), words[1]));
  }
  return out;
}

function rpmVersions(text: string | undefined): Map<string, string> {
  // Kernels are there more than once, and the last one is the newest.
  return new Map(
    lines(text).flatMap((line) => {
      const [name, version, more] = line.split(" ");
      return version && !more ? [[name, version] as const] : [];
    }),
  );
}

const ENTITIES: Record<string, string> = {
  "&quot;": '"',
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};

function zypper(text: string | undefined): UpdatePackage[] {
  const kept = (text ?? "").replace(/<to-remove>[\s\S]*?<\/to-remove>/g, "");
  return [...kept.matchAll(/<solvable type="package" ([^>]*)>/g)].flatMap(
    ([, raw]) => {
      const attr = (name: string) =>
        new RegExp(`(?:^| )${name}="([^"]*)"`)
          .exec(raw)?.[1]
          .replace(/&\w+;/g, (entity) => ENTITIES[entity] ?? entity);
      const name = attr("name");
      const to = attr("edition");
      return name && to ? [item(name, attr("edition-old"), to)] : [];
    },
  );
}

/** `curl 8.4.0-1 -> 8.5.0-1`, with `[ignored]` after a held one. */
function pacman(text: string | undefined) {
  const packages: UpdatePackage[] = [];
  let held = 0;
  for (const line of lines(text)) {
    const found = /^(\S+) (\S+) -> (\S+)( \[ignored\])?$/.exec(line);
    if (found?.[4]) held++;
    else if (found) packages.push(item(found[1], found[2], found[3]));
  }
  return { packages, held };
}

/** `(1/10) Upgrading musl (1.2.5-r0 -> 1.2.5-r4)` */
function apk(text: string | undefined): UpdatePackage[] {
  return lines(text).flatMap((line) => {
    const found =
      /^\(\s*\d+\/\d+\) (?:Upgrading|Installing) (\S+) \((?:(\S+) -> )?(\S+)\)$/.exec(
        line,
      );
    return found ? [item(found[1], found[2], found[3])] : [];
  });
}

/** `\tcurl: 8.4.0 -> 8.5.0 [FreeBSD]` and `\tnewlib: 1.0 [FreeBSD]` */
function pkg(text: string | undefined): UpdatePackage[] {
  let removing = false;
  return lines(text).flatMap((line) => {
    if (/^\S.*:$/.test(line)) removing = /REMOVED/.test(line);
    const found = /^\s+(\S+): (\S+)(?: -> (\S+))?(?: [[(].*)?$/.exec(line);
    if (!found || removing) return [];
    return [item(found[1], found[3] ? found[2] : null, found[3] ?? found[2])];
  });
}

/** The line that says best why a package manager stopped. */
export function failReason(text: string): string {
  const all = text
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("@@"));
  if (/invalid or corrupted package \(PGP signature\)/.test(text)) {
    return "The package signing keys on this host are out of date. Update archlinux-keyring first, then try again";
  }
  const said = all.filter((line) =>
    /^(E:|Err:|error\b|ERROR|fatal|No route|Could not|Problem)/i.test(line),
  );
  return (said.at(-1) ?? all.at(-1) ?? "").slice(0, 300);
}

const MANAGERS: readonly UpdateManager[] = [
  "apt",
  "dnf",
  "yum",
  "zypper",
  "pacman",
  "apk",
  "pkg",
];

/** Nothing to do has its own exit code in some managers. */
const FINE: Partial<Record<UpdateManager, readonly number[]>> = {
  dnf: [0, 100],
  yum: [0, 100],
  zypper: [0, 100, 101, 102, 103, 106],
};

function readPackages(
  manager: UpdateManager,
  text: Record<string, string>,
): Pick<ParsedCheck, "packages" | "security" | "held"> {
  const has = (list: UpdatePackage[]) => (list.length > 0 ? list : null);
  switch (manager) {
    case "apt":
      return {
        packages: apt(text.ALL),
        security: has(apt(text.SECURITY)),
        held: aptHeld(text.ALL),
      };
    case "dnf":
    case "yum": {
      const installed = rpmVersions(text.INSTALLED);
      return {
        packages: dnf(text.ALL, installed),
        security: has(dnf(text.SECURITY, installed)),
        held: 0,
      };
    }
    case "zypper":
      return {
        packages: zypper(text.ALL),
        security: has(zypper(text.SECURITY)),
        held: 0,
      };
    case "pacman":
      return { ...pacman(text.ALL), security: null };
    case "apk":
      return { packages: apk(text.ALL), security: null, held: 0 };
    default:
      return { packages: pkg(text.ALL), security: null, held: 0 };
  }
}

export function parseCheck(stdout: string): ParsedCheck {
  const text = sampleSections(stdout);
  const named = text.MANAGER ?? "";
  const manager = MANAGERS.find((entry) => entry === named) ?? null;
  const base: ParsedCheck = {
    manager,
    image: named === "image",
    packages: [],
    security: null,
    held: 0,
    bootId: text.BOOT ?? "",
    error: null,
    warning: null,
  };
  if (!manager) return base;
  const refresh = (text.REFRESH ?? "").trim();
  const read = readPackages(manager, text);
  const code = Number.parseInt(text.CODE ?? "", 10);
  if (!(FINE[manager] ?? [0]).includes(code)) {
    return {
      ...base,
      error: failReason(text.ALL || refresh || text.WAIT || ""),
    };
  }
  return {
    ...base,
    ...read,
    packages: read.packages.slice(0, MAX_PACKAGES),
    security: read.security?.slice(0, MAX_PACKAGES) ?? null,
    warning: refresh ? failReason(refresh) : null,
  };
}
