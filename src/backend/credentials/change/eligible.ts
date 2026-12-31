/** Which credentials and hosts a change may touch, and in what order. */
import {
  createCurrentCredentialChangeRepository,
  createCurrentCredentialRepository,
  createCurrentHostResolutionRepository,
} from "../../database/repositories/factory.js";
import type { HostResolutionHostRecord } from "../../database/repositories/host-resolution-repository.js";
import { credentialStorageAllowed } from "../../hosts/credential-storage.js";
import { pickResolvedUsername } from "../../hosts/credential-username.js";
import { isSecretReference } from "../../hosts/external-secrets.js";
import { hostLock } from "../../hosts/locks.js";
import { isSecretManagerReference } from "../../../types/secret-reference.js";
import { loginOf, sameLogin, type SavedLogin } from "./logins.js";
import type { ChangeKind, Login } from "./types.js";

export type CredentialBlock =
  | "shared"
  | "storage-off"
  | "secret-manager"
  | "certificate"
  | "empty"
  | "unreadable-key"
  | "running";

export type HostBlock =
  | "gone"
  | "locked"
  | "shared"
  | "no-ssh"
  | "directory"
  | "own-login"
  | "same-account";

const isReference = (value: unknown) =>
  isSecretReference(value) || isSecretManagerReference(value);

export function credentialBlock(saved: SavedLogin): CredentialBlock | null {
  if (saved.sharedSource) return "shared";
  if (!credentialStorageAllowed()) return "storage-off";
  if (
    [saved.password, saved.key, saved.privateKey, saved.keyPassword].some(
      isReference,
    )
  ) {
    return "secret-manager";
  }
  if (saved.certPublicKey) return "certificate";
  const login = loginOf(saved);
  if (login.kind === "password") return login.password ? null : "empty";
  return login.publicKey ? null : "unreadable-key";
}

function blockOf(
  host: HostResolutionHostRecord,
  from: ChangeKind,
  to: ChangeKind,
): HostBlock | null {
  if (hostLock(host.id)) return "locked";
  if (host.sharedSource) return "shared";
  if (!host.enableSsh) return "no-ssh";
  if (host.username?.includes("$external.")) return "directory";
  // The host's own password goes before the credential's, so the change
  // would never reach it. Next to a key it is only a second step.
  if (host.password && (from === "password" || to === "password")) {
    return "own-login";
  }
  return null;
}

/** Why this host can't be changed right now. */
export async function hostBlock(
  userId: string,
  hostId: number,
  from: ChangeKind,
  to: ChangeKind,
): Promise<HostBlock | null> {
  const host =
    await createCurrentHostResolutionRepository().findHostByIdForUser(
      hostId,
      userId,
    );
  return host ? blockOf(host, from, to) : "gone";
}

function jumpIds(host: { jumpHosts: string | null }): number[] {
  try {
    const parsed = JSON.parse(host.jumpHosts || "[]") as Array<{
      hostId?: unknown;
    }>;
    return parsed.map((jump) => Number(jump?.hostId)).filter((id) => id > 0);
  } catch {
    return [];
  }
}

type Named = { id: number; username: string | null };

export function userNameOf(
  host: HostResolutionHostRecord,
  credentials: Named[],
): string {
  const saved = credentials.find((entry) => entry.id === host.credentialId);
  return (
    pickResolvedUsername(
      host.username,
      saved?.username,
      host.overrideCredentialUsername,
    ) ?? ""
  );
}

/** Two entries with the same one are the same account on the same machine. */
export function machineOf(
  host: HostResolutionHostRecord,
  credentials: Named[],
): string {
  return JSON.stringify([
    host.ip.trim().toLowerCase(),
    host.port || 22,
    userNameOf(host, credentials),
    jumpIds(host),
    host.useSocks5 ? [host.socks5Host, host.socks5Port] : null,
  ]);
}

export interface PlanHost {
  id: number;
  name: string;
  address: string;
  username: string;
  block: HostBlock | null;
  /** Entries for the same account, changed together. */
  with: number[];
  /**
   * 0 for most. A jump host comes after every host that is reached through
   * it, so its number is one higher than theirs.
   */
  turn: number;
}

export interface ChangePlan {
  credentialId: number;
  name: string;
  kind: ChangeKind;
  block: CredentialBlock | null;
  /** The change that is still open for it. */
  changeId: string | null;
  hosts: PlanHost[];
  /** Logins on other people's hosts, which keep the old one. */
  others: number;
}

/** Everything that uses a credential, without connecting to any of it. */
export async function planChange(
  userId: string,
  credentialId: number,
  to?: ChangeKind,
): Promise<ChangePlan | null> {
  const credentials = createCurrentCredentialRepository();
  const saved = await credentials.findDecryptedByIdForUser(
    userId,
    credentialId,
  );
  if (!saved) return null;
  const changes = createCurrentCredentialChangeRepository();
  const [open, uses, all, savedAll] = await Promise.all([
    changes.findOpenFor(credentialId),
    changes.countUses(credentialId, userId),
    createCurrentHostResolutionRepository().findHostsByUserId(userId),
    credentials.listDecryptedByUserId(userId),
  ]);
  const login = loginOf(saved);
  const byId = new Map(savedAll.map((entry) => [entry.id, entry]));

  const machines = new Map<string, HostResolutionHostRecord[]>();
  for (const host of all) {
    const machine = machineOf(host, savedAll);
    machines.set(machine, [...(machines.get(machine) ?? []), host]);
  }
  const users = all.filter((host) => host.credentialId === credentialId);
  const turns = turnsOf(users);
  const hosts = users.map((host): PlanHost => {
    const same = (machines.get(machineOf(host, savedAll)) ?? []).filter(
      (other) => other.id !== host.id,
    );
    const username = userNameOf(host, savedAll);
    const block =
      blockOf(host, login.kind, to ?? login.kind) ??
      (same.some(
        (other) =>
          other.credentialId !== credentialId && holdsLogin(other, login, byId),
      )
        ? "same-account"
        : null);
    return {
      id: host.id,
      name: host.name || host.ip,
      address: `${host.ip}:${host.port || 22}`,
      username,
      block,
      with: same
        .filter((other) => other.credentialId === credentialId)
        .map((other) => other.id),
      turn: turns.get(host.id) ?? 0,
    };
  });
  // One entry that can't change holds back the others for its account.
  const blocks = new Map(hosts.map((host) => [host.id, host.block]));
  for (const host of hosts) {
    host.block ??= host.with.some((id) => blocks.get(id))
      ? "same-account"
      : null;
  }
  return {
    credentialId,
    name: String(saved.name),
    kind: login.kind,
    block: open ? "running" : credentialBlock(saved),
    changeId: open?.userId === userId ? open.id : null,
    hosts,
    others: uses.others,
  };
}

function holdsLogin(
  host: HostResolutionHostRecord,
  login: Login,
  credentials: Map<number, SavedLogin>,
): boolean {
  const saved = host.credentialId
    ? credentials.get(host.credentialId)
    : {
        password: host.password,
        key: host.key,
        keyPassword: host.keyPassword,
      };
  return !!saved && sameLogin(loginOf(saved), login);
}

/** How late each host has to come, so no change cuts off another's way in. */
export function turnsOf(
  hosts: Array<{ id: number; jumpHosts: string | null }>,
): Map<number, number> {
  const through = new Map<number, number[]>();
  for (const host of hosts) {
    for (const jump of jumpIds(host)) {
      through.set(jump, [...(through.get(jump) ?? []), host.id]);
    }
  }
  const turns = new Map<number, number>();
  const visit = (id: number, seen: Set<number>): number => {
    const known = turns.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const users = through.get(id) ?? [];
    const turn = users.length
      ? 1 + Math.max(...users.map((user) => visit(user, seen)))
      : 0;
    turns.set(id, turn);
    return turn;
  };
  for (const host of hosts) visit(host.id, new Set());
  return turns;
}
