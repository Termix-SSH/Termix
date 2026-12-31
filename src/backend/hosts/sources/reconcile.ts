/**
 * Turns what a source lists into hosts: finds the host each machine already
 * is, writes what changed and adds the new ones.
 *
 * `written` on a link is what the last sync wrote. A field that no longer
 * holds it was changed by hand and belongs to the user from then on.
 */

import { isDeepStrictEqual } from "node:util";
import type {
  PluginHostCreateInput,
  PluginHostRecord,
  PluginHostUpdateInput,
} from "../../plugins/sdk/backend.js";
import type {
  HostSourceLinkRecord,
  HostSourceLinkValues,
  HostSourceRecord,
  HostSourceRepository,
} from "../../database/repositories/host-source-repository.js";
import { trashDays } from "../../trash/trash.js";
import {
  DEFAULT_USERNAME,
  type SourceMachine,
  type SourceMachines,
  type SourceType,
} from "./types.js";

/** What sync last wrote. A field that is left out belongs to the user. */
export interface Written {
  name?: string;
  ip?: string;
  /** `folder:<path>` or `host:<id>`. */
  place?: string;
  tags: string[];
  goneTagged?: boolean;
  /** The user made this host before it was matched. */
  linked?: boolean;
}

export interface SyncResult {
  created: number;
  /** Matched to a host that was already there. */
  linked: number;
  updated: number;
  unchanged: number;
  /** Picked, but without an address so far. */
  waiting: number;
  gone: number;
  deleted: number;
  /** New machines a source without Keep in sync leaves alone. */
  notAdded: number;
  failed: number;
}

export type SourceStore = Pick<
  HostSourceRepository,
  "listLinks" | "listOtherLinks" | "saveLink" | "deleteLink"
>;

interface ReconcileInput {
  source: HostSourceRecord;
  config: Record<string, unknown>;
  type: SourceType;
  listing: SourceMachines;
  store: SourceStore;
  /** Machine ids the user picked. Every other new one is left out for good. */
  picks?: ReadonlySet<string>;
  /** The login name of the source's credential. */
  credentialUsername?: string | null;
  onError?: (machine: string, error: unknown) => void;
  signal?: AbortSignal;
}

const NO_ADDRESS = new Set(["", "0.0.0.0", "::", "localhost", "127.0.0.1"]);

const addressKey = (value: string | null | undefined): string =>
  (value ?? "").trim().toLowerCase();

function cleanTags(tags: string[]): string[] {
  // Hosts keep their tags in one comma separated column.
  return [...new Set(tags.map((tag) => tag.replace(/,/g, " ").trim()))].filter(
    Boolean,
  );
}

function hostTags(host: PluginHostRecord): string[] {
  return (host.tags ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function parseWritten(value: string | null | undefined): Written {
  try {
    const parsed = JSON.parse(value ?? "") as Written | null;
    if (parsed && Array.isArray(parsed.tags)) return parsed;
  } catch {
    // An unreadable baseline leaves every field to the user.
  }
  return { tags: [] };
}

function placeOf(host: PluginHostRecord): string {
  return host.parentHostId
    ? `host:${host.parentHostId}`
    : `folder:${host.folder ?? ""}`;
}

function placeFields(
  place: string,
): Pick<PluginHostUpdateInput, "folder" | "parentHostId"> {
  return place.startsWith("host:")
    ? { parentHostId: Number(place.slice(5)) }
    : { folder: place.slice(7), parentHostId: null };
}

/** Whether a host is the other one, or sits somewhere under it. */
function isUnder(
  hosts: ReadonlyMap<number, PluginHostRecord>,
  hostId: number,
  ancestorId: number,
): boolean {
  const seen = new Set<number>();
  let current: number | null = hostId;
  while (current !== null && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = hosts.get(current)?.parentHostId ?? null;
  }
  return false;
}

export function sourceFolder(
  source: Pick<HostSourceRecord, "folder" | "name">,
  listing: Pick<SourceMachines, "label">,
): string {
  return source.folder?.trim() || listing.label?.trim() || source.name;
}

function wantedPlace(
  source: HostSourceRecord,
  listing: SourceMachines,
  machine: SourceMachine,
  hosts: ReadonlyMap<number, PluginHostRecord>,
  hostId: number | null,
): string {
  const parent = machine.parent;
  if (
    source.placement === "parent" &&
    parent?.hostId &&
    hosts.has(parent.hostId) &&
    !(hostId && isUnder(hosts, parent.hostId, hostId))
  ) {
    return `host:${parent.hostId}`;
  }
  const folder = sourceFolder(source, listing);
  return source.placement === "group" && parent?.name
    ? `folder:${folder} / ${parent.name}`
    : `folder:${folder}`;
}

/**
 * One field: written when it still holds what sync wrote, left alone once
 * the user changed it. `last` is the baseline to keep.
 */
function follow(
  current: string,
  last: string | undefined,
  want: string | undefined,
): { write?: string; last: string | undefined } {
  if (last === undefined || want === undefined) return { last };
  if (current === want) return { last: want };
  if (current === last) return { write: want, last: want };
  return { last };
}

export interface Matched {
  host: PluginHostRecord;
  written: Written;
  /** How it was found. Only an address match is a guess. */
  by: "link" | "source" | "claim" | "address";
  /** The other source's link, when this one takes the machine over. */
  from?: HostSourceLinkRecord;
}

/** Finds the host a machine already is, without writing anything. */
export async function createMatcher(input: {
  source: Pick<HostSourceRecord, "id" | "userId" | "type" | "folder" | "name">;
  config: Record<string, unknown>;
  type: SourceType;
  listing: SourceMachines;
  store: Pick<SourceStore, "listLinks" | "listOtherLinks">;
}) {
  const { source, type, listing, store } = input;
  const scope = listing.scope ?? null;
  const owned = await type.hosts.listOwned();
  const hosts = new Map(owned.map((host) => [host.id, host]));
  const links = new Map(
    (source.id ? await store.listLinks([source.id]) : []).map((link) => [
      link.machineId,
      link,
    ]),
  );
  const others = await store.listOtherLinks(source);
  const sameScope = new Map(
    others
      .filter(
        (other) =>
          scope !== null &&
          other.source.type === source.type &&
          other.source.scope === scope,
      )
      .map((other) => [other.link.machineId, other]),
  );
  const inOther = new Set(others.map((other) => other.link.hostId));
  const taken = new Set<number>(
    // A link without a baseline is one an upgrade made. Its claim has more.
    [...links.values()].flatMap((link) =>
      link.hostId && link.written ? [link.hostId] : [],
    ),
  );

  const claims = new Map<
    string,
    { host: PluginHostRecord; written: Written }
  >();
  const claimedHosts = new Set<number>();
  /** Machines whose host another source has. */
  const claimedElsewhere = new Set<string>();
  const base = sourceFolder(source, listing);
  const machines = new Map(listing.machines.map((m) => [m.id, m]));
  for (const host of type.claim ? owned : []) {
    const claim = type.claim!(host, {
      config: input.config,
      scope,
      machines: listing.machines,
    });
    if (!claim) continue;
    claimedHosts.add(host.id);
    if (inOther.has(host.id)) claimedElsewhere.add(claim.machineId);
    if (taken.has(host.id) || inOther.has(host.id)) continue;
    if (claims.has(claim.machineId)) continue;
    const tags = cleanTags(claim.tags);
    const written: Written = claim.linked ? { tags, linked: true } : { tags };
    // The old sync wrote a plain address, so a name was typed by the user.
    if (/^[0-9.]+$/.test(host.ip) || host.ip.includes(":")) {
      written.ip = host.ip;
    }
    if (!claim.linked) {
      if (host.name === machines.get(claim.machineId)?.name) {
        written.name = host.name ?? "";
      }
      const folder = host.folder ?? "";
      const own = [base, source.name].some(
        (name) => folder === name || folder.startsWith(`${name} / `),
      );
      if (
        host.parentHostId
          ? host.parentHostId === claim.parentHostId
          : own || !folder
      ) {
        written.place = placeOf(host);
      }
    }
    claims.set(claim.machineId, { host, written });
  }

  return {
    hosts,
    links,
    /** The host is another source's, or null when nothing has the machine. */
    find(machine: SourceMachine): Matched | "elsewhere" | null {
      const link = links.get(machine.id);
      const own = link?.hostId ? hosts.get(link.hostId) : undefined;
      if (own && !link!.written && claims.get(machine.id)?.host === own) {
        return { ...claims.get(machine.id)!, by: "claim" };
      }
      if (own) {
        return { host: own, written: parseWritten(link!.written), by: "link" };
      }

      const other = sameScope.get(machine.id);
      const otherHost = other?.link.hostId
        ? hosts.get(other.link.hostId)
        : undefined;
      if (other && otherHost) {
        // The other source looks after it, unless it stopped doing that.
        if (other.source.keepInSync && other.source.failCount === 0) {
          return "elsewhere";
        }
        const written = parseWritten(other.link.written);
        return {
          host: otherHost,
          // Where it sits came from the other source's settings.
          written: { ...written, place: undefined },
          by: "source",
          from: other.link,
        };
      }

      const claim = claims.get(machine.id);
      if (claim && !taken.has(claim.host.id)) return { ...claim, by: "claim" };

      if (claimedElsewhere.has(machine.id)) return "elsewhere";

      for (const address of machine.addresses.map(addressKey)) {
        if (NO_ADDRESS.has(address)) continue;
        const same = owned.filter(
          (host) =>
            addressKey(host.ip) === address && !claimedHosts.has(host.id),
        );
        // More hosts on one address says nothing about which one it is.
        if (same.length !== 1 || taken.has(same[0].id)) continue;
        if (machine.parent?.hostId === same[0].id) continue;
        if (inOther.has(same[0].id)) return "elsewhere";
        return {
          host: same[0],
          written: { ip: same[0].ip, tags: [], linked: true },
          by: "address",
        };
      }
      return null;
    },
    take(hostId: number) {
      taken.add(hostId);
    },
  };
}

function newHost(
  source: HostSourceRecord,
  type: Pick<SourceType, "defaultUsername">,
  machine: SourceMachine,
  want: { place: string; tags: string[] },
  credentialUsername: string | null | undefined,
): PluginHostCreateInput {
  const { pluginSettings, ...extra } = machine.create ?? {};
  const shared = {
    ...extra,
    name: machine.name,
    ip: machine.addresses[0],
    tags: want.tags,
    ...placeFields(want.place),
  };
  if (machine.system === "windows") {
    return {
      ...shared,
      port: 3389,
      username: machine.username ?? "",
      connectionType: "rdp",
      enableSsh: false,
      authType: "password",
      pluginSettings: {
        ...pluginSettings,
        "remote-desktop": { enableRdp: true, rdpPort: 3389 },
      },
    } as PluginHostCreateInput;
  }
  if (machine.login) {
    return {
      ...shared,
      port: extra.port ?? 22,
      username:
        machine.username ||
        source.username ||
        credentialUsername ||
        (type.defaultUsername ?? DEFAULT_USERNAME),
      connectionType: "ssh",
      enableSsh: true,
      authType: machine.login,
      credentialId: null,
      pluginSettings,
    } as PluginHostCreateInput;
  }
  const credential = source.authType === "credential" && source.credentialId;
  const username = machine.username || source.username || "";
  return {
    ...shared,
    port: extra.port ?? 22,
    // Without a name of its own the host uses the credential's.
    username:
      username ||
      (credential ? "" : (type.defaultUsername ?? DEFAULT_USERNAME)),
    connectionType: "ssh",
    enableSsh: true,
    // The credential was deleted: ask for the login instead.
    authType:
      source.authType === "credential" && !credential
        ? "none"
        : source.authType,
    credentialId: credential || null,
    overrideCredentialUsername: !!credential && !!username,
    pluginSettings,
  } as PluginHostCreateInput;
}

/** What the machines of one sync share. */
interface SyncRun extends ReconcileInput {
  matcher: Awaited<ReturnType<typeof createMatcher>>;
  result: SyncResult;
}

function settingsFor(
  { type, config, listing }: SyncRun,
  machine: SourceMachine,
  current: Record<string, unknown>,
  linked: boolean,
) {
  if (!type.hostSettings) return {};
  const scope = listing.scope ?? null;
  return type.hostSettings(machine, { current, config, scope, linked });
}

async function saveLink(
  { matcher, store, source }: SyncRun,
  machineId: string,
  values: HostSourceLinkValues,
): Promise<void> {
  const link = matcher.links.get(machineId);
  const same =
    link &&
    Object.entries(values).every(
      ([key, value]) => link[key as keyof HostSourceLinkRecord] === value,
    );
  if (!same) await store.saveLink(source.id, machineId, values);
}

/** The name, address and place that changed at the source, and the baseline. */
function followFields(
  { source, listing, matcher }: SyncRun,
  machine: SourceMachine,
  { host, written }: Matched,
): { patch: PluginHostUpdateInput; next: Written } {
  const name = follow(host.name ?? "", written.name, machine.name || undefined);
  const ip = follow(host.ip, written.ip, machine.addresses[0]);
  const place = follow(
    placeOf(host),
    written.place,
    wantedPlace(source, listing, machine, matcher.hosts, host.id),
  );
  return {
    patch: {
      ...(name.write === undefined ? {} : { name: name.write }),
      ...(ip.write === undefined ? {} : { ip: ip.write }),
      ...(place.write === undefined ? {} : placeFields(place.write)),
    },
    next: {
      tags: cleanTags(machine.tags),
      ...(written.linked ? { linked: true } : {}),
      name: name.last,
      ip: ip.last,
      place: place.last,
    },
  };
}

/** The host's tags with the ones the source changed. */
function followTags(
  goneTag: string,
  { host, written, by }: Matched,
  wanted: string[],
): string[] {
  const drop = new Set(written.tags.filter((tag) => !wanted.includes(tag)));
  if (written.goneTagged || by === "claim") drop.add(goneTag);
  return [
    ...new Set([
      ...hostTags(host).filter((tag) => !drop.has(tag)),
      // One the user took off stays off.
      ...wanted.filter((tag) => !written.tags.includes(tag)),
    ]),
  ];
}

/** Writes what changed at the source to the host the machine already is. */
async function updateMatched(
  run: SyncRun,
  machine: SourceMachine,
  match: Matched,
): Promise<void> {
  const { type, store, matcher, result } = run;
  const { host, written } = match;
  const { patch, next } = followFields(run, machine, match);

  const tags = followTags(type.goneTag, match, next.tags);
  if (!isDeepStrictEqual(tags, hostTags(host))) patch.tags = tags;

  const own = await settingsFor(
    run,
    machine,
    host.pluginSettings,
    written.linked === true,
  );
  const changed = Object.entries(own).filter(
    ([key, value]) => !isDeepStrictEqual(host.pluginSettings[key], value),
  );
  if (changed.length > 0) {
    patch.pluginSettings = { [type.featureId]: Object.fromEntries(changed) };
  }

  const changes = Object.keys(patch).length > 0;
  if (changes) {
    const updated = await type.hosts.update(host.id, patch);
    if (updated) matcher.hosts.set(host.id, updated);
  }
  if (match.from) await store.deleteLink(match.from.id);
  matcher.take(host.id);
  const wasLinked = matcher.links.get(machine.id)?.hostId === host.id;
  await saveLink(run, machine.id, {
    hostId: host.id,
    waiting: false,
    written: JSON.stringify(next),
    goneAt: null,
  });
  if (!wasLinked) result.linked++;
  else if (changes) result.updated++;
  else result.unchanged++;
}

async function addMachine(run: SyncRun, machine: SourceMachine): Promise<void> {
  const { source, type, listing, matcher } = run;
  const tags = cleanTags(machine.tags);
  const place = wantedPlace(source, listing, machine, matcher.hosts, null);
  const own = await settingsFor(run, machine, {}, false);
  // Something to show until the source knows the name.
  const name = machine.name || machine.id;
  const values = newHost(
    source,
    type,
    { ...machine, name },
    { place, tags },
    run.credentialUsername,
  );
  const host = await type.hosts.create({
    ...values,
    pluginSettings: {
      ...values.pluginSettings,
      ...(Object.keys(own).length > 0 ? { [type.featureId]: own } : {}),
    },
  });
  matcher.hosts.set(host.id, host);
  matcher.take(host.id);
  const written: Written = { name, ip: host.ip, place, tags };
  await saveLink(run, machine.id, {
    hostId: host.id,
    waiting: false,
    written: JSON.stringify(written),
    goneAt: null,
  });
  run.result.created++;
}

async function syncMachine(
  run: SyncRun,
  machine: SourceMachine,
): Promise<void> {
  const { source, picks, matcher, result } = run;
  const link = matcher.links.get(machine.id);
  const linked = !!link?.hostId && matcher.hosts.has(link.hostId);
  const picked = picks?.has(machine.id) ?? false;
  if (!linked && picks && !picked) {
    return saveLink(run, machine.id, { hostId: null, waiting: false });
  }
  // Left out before, or its host was deleted.
  if (!linked && link && !link.waiting && !picked) return;

  const match = matcher.find(machine);
  if (match === "elsewhere") {
    result.unchanged++;
    return;
  }
  const wanted =
    picked || link?.waiting || (source.keepInSync && !machine.optional);
  if (match && (match.by !== "address" || wanted)) {
    return updateMatched(run, machine, match);
  }
  if (!wanted) {
    if (!machine.optional) result.notAdded++;
    return;
  }
  if (machine.addresses[0]) return addMachine(run, machine);
  await saveLink(run, machine.id, { hostId: null, waiting: true });
  result.waiting++;
}

/**
 * Tags the host of a machine the source no longer lists, or moves it to the
 * trash. With the trash off it is only tagged, so no login is ever lost.
 */
async function syncGone(
  run: SyncRun,
  link: HostSourceLinkRecord,
  host: PluginHostRecord,
): Promise<void> {
  const { source, type, store, listing, result } = run;
  const written = parseWritten(link.written);
  if (
    source.onGone === "delete" &&
    listing.machines.length > 0 &&
    !written.linked &&
    trashDays() > 0
  ) {
    await type.hosts.delete(host.id);
    await store.deleteLink(link.id);
    result.deleted++;
    return;
  }
  if (source.onGone !== "keep" && !written.goneTagged) {
    const tags = hostTags(host);
    if (!tags.includes(type.goneTag)) {
      await type.hosts.update(host.id, { tags: [...tags, type.goneTag] });
    }
    written.goneTagged = true;
  }
  await saveLink(run, link.machineId, {
    written: JSON.stringify(written),
    goneAt: link.goneAt ?? new Date().toISOString(),
  });
  result.gone++;
}

export async function reconcile(input: ReconcileInput): Promise<SyncResult> {
  const { listing, store, onError } = input;
  const result: SyncResult = {
    created: 0,
    linked: 0,
    updated: 0,
    unchanged: 0,
    waiting: 0,
    gone: 0,
    deleted: 0,
    notAdded: 0,
    failed: 0,
  };
  const matcher = await createMatcher(input);
  const run: SyncRun = { ...input, matcher, result };

  const seen = new Set<string>();
  for (const machine of listing.machines) {
    input.signal?.throwIfAborted();
    if (seen.has(machine.id)) continue;
    seen.add(machine.id);
    try {
      await syncMachine(run, machine);
    } catch (error) {
      result.failed++;
      onError?.(machine.name || machine.id, error);
    }
  }

  for (const link of matcher.links.values()) {
    if (seen.has(link.machineId)) continue;
    const host = link.hostId ? matcher.hosts.get(link.hostId) : undefined;
    // An empty list is more likely a problem over there than no machines.
    if (!host) {
      if (listing.machines.length > 0) await store.deleteLink(link.id);
      continue;
    }
    try {
      await syncGone(run, link, host);
    } catch (error) {
      result.failed++;
      onError?.(host.name ?? host.ip, error);
    }
  }
  return result;
}
