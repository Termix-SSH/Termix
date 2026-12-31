/**
 * Which saved login each host uses while a change runs.
 *
 * One credential can't hold both logins, so while hosts move the first one
 * keeps the old login and a second one, "(new)", holds the new. A host points
 * at the second only once it was signed in to with it. When all is done the
 * hosts that did not change get "(Old)", the first takes the new login and
 * the second goes away. At every moment each host has the login that works.
 *
 * phase says who holds what:
 * - moving: the first has the old login, "(new)" the new one.
 * - swapped: the first has the new login, "(Old)" the old one.
 * - apart: like moving, but for good. The first could not take the new login,
 *   because someone changed it or other people's hosts still use it.
 */
import {
  createCurrentCredentialChangeRepository,
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentHostResolutionRepository,
} from "../../database/repositories/factory.js";
import type {
  ChangeHostRecord,
  ChangeRecord,
} from "../../database/repositories/credential-change-repository.js";
import { withEditLock } from "../../edits/edit-version.js";
import { deleteOwnedCredential } from "../../hosts/delete-credential.js";
import {
  applyOverrideChange,
  changeHostOverrides,
} from "../../hosts/defaults/overrides.js";
import { recompute } from "../../hosts/defaults/recompute.js";
import { hostLock } from "../../hosts/locks.js";
import { parseKeyForStorage } from "../../hosts/stored-ssh-key.js";
import {
  CORE_NAMESPACE,
  parseDefaultOverrides,
} from "../../../types/host-defaults.js";
import { publicKeyFromPrivate } from "../../plugins/sdk/ssh-keys.js";
import { hostLoginChanged } from "../login-changed.js";
import type { Login } from "./types.js";

type Side = "new" | "old";
export type SavedLogin = NonNullable<
  Awaited<
    ReturnType<
      ReturnType<
        typeof createCurrentCredentialRepository
      >["findDecryptedByIdForUser"]
    >
  >
>;

const AUTH: [string, string] = [CORE_NAMESPACE, "auth"];

function publicLine(key: string, passphrase?: string | null): string | null {
  try {
    return publicKeyFromPrivate(key, passphrase ?? undefined);
  } catch {
    return null;
  }
}

/** The login inside a saved credential. A key goes before a password. */
export function loginOf(
  saved: Partial<
    Pick<SavedLogin, "password" | "key" | "privateKey" | "keyPassword">
  >,
): Login {
  const key = saved.privateKey || saved.key || null;
  return {
    kind: key ? "key" : "password",
    password: saved.password || null,
    key,
    keyPassword: key ? saved.keyPassword || null : null,
    // Read from the key itself: the saved line may be someone's typo.
    publicKey: key ? publicLine(key, saved.keyPassword) : null,
  };
}

export function sameLogin(a: Login, b: Login): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === "password"
    ? a.password === b.password
    : (a.publicKey ?? "").split(/\s+/)[1] ===
        (b.publicKey ?? "").split(/\s+/)[1];
}

/** The columns of a credential that hold this login. */
function secretColumns(login: Login) {
  if (login.kind === "password") {
    return {
      authType: "password",
      password: login.password,
      key: null,
      privateKey: null,
      publicKey: null,
      keyPassword: null,
      keyType: null,
      detectedKeyType: null,
      certPublicKey: null,
    };
  }
  const info = parseKeyForStorage(login.key!, login.keyPassword);
  return {
    authType: "key",
    // A password next to the key still works on the hosts.
    password: login.password,
    key: login.key,
    privateKey: info.privateKey,
    publicKey: login.publicKey ?? info.publicKey,
    keyPassword: login.keyPassword,
    detectedKeyType: info.keyType || null,
    certPublicKey: null,
  };
}

async function saved(
  userId: string,
  id: number | null,
): Promise<SavedLogin | null> {
  return id
    ? createCurrentCredentialRepository().findDecryptedByIdForUser(userId, id)
    : null;
}

/** Every credential a host of this change may point at. */
function ours(change: ChangeRecord): number[] {
  return [
    change.credentialId,
    change.newCredentialId,
    change.oldCredentialId,
  ].filter((id): id is number => id !== null);
}

export function belongsTo(
  change: ChangeRecord,
  credentialId: number | null,
): boolean {
  return credentialId !== null && ours(change).includes(credentialId);
}

/** The second credential for one side, made the first time it is needed. */
function secondLogin(
  change: ChangeRecord,
  side: Side,
  login: Login,
): Promise<number> {
  return withEditLock(`credential-change:${change.id}`, () =>
    findOrMake(change, side, login),
  );
}

async function findOrMake(
  change: ChangeRecord,
  side: Side,
  login: Login,
): Promise<number> {
  const column = side === "new" ? "newCredentialId" : "oldCredentialId";
  const known = await saved(change.userId, change[column]);
  if (known) return known.id;
  const changes = createCurrentCredentialChangeRepository();
  const syncId = side === "new" ? change.newSyncId : change.oldSyncId;
  let id = await changes.findCredentialIdBySyncId(change.userId, syncId);
  if (id === null) {
    const first = await saved(change.userId, change.credentialId);
    const made =
      await createCurrentCredentialRepository().createEncryptedForUser(
        change.userId,
        {
          userId: change.userId,
          syncId,
          name: `${change.credentialName} (${side === "new" ? "new" : "Old"})`,
          description: first?.description ?? null,
          folder: first?.folder ?? null,
          tags: first?.tags ?? null,
          username: first?.username ?? null,
          ...secretColumns(login),
          ...(side === "old"
            ? { secretChangedAt: first?.secretChangedAt ?? null }
            : {}),
        },
      );
    id = made.id;
  }
  change[column] = id;
  await changes.update(change.id, { [column]: id });
  return id;
}

function holder(change: ChangeRecord, side: Side, login: Login) {
  const first = (change.phase === "swapped") === (side === "new");
  return first
    ? Promise.resolve(change.credentialId)
    : secondLogin(change, side, login);
}

/** Gives a host the login it was just signed in to with. */
export async function pointHost(
  change: ChangeRecord,
  row: ChangeHostRecord,
  side: Side,
  logins: { old: Login; next: Login },
  /** The saved sudo password was this account's own. */
  sudoIsLogin = false,
): Promise<void> {
  const login = side === "new" ? logins.next : logins.old;
  await withEditLock(`host:${row.hostId}`, async () => {
    const target = await holder(change, side, login);
    await setHostLogin(change, row.hostId, target, {
      row,
      sudo: { from: logins, to: login, isLogin: sudoIsLogin },
    });
  });
}

async function setHostLogin(
  change: ChangeRecord,
  hostId: number,
  target: number,
  options: {
    row?: ChangeHostRecord;
    sudo?: {
      from: { old: Login; next: Login };
      to: Login;
      isLogin: boolean;
    };
  } = {},
): Promise<void> {
  const { userId } = change;
  const resolution = createCurrentHostResolutionRepository();
  let host = await resolution.findHostByIdForUser(hostId, userId);
  // Someone gave the host another login meanwhile. That one is theirs.
  if (!host || !belongsTo(change, host.credentialId)) return;

  let own = parseDefaultOverrides(host.defaultOverrides);
  if (!own?.[CORE_NAMESPACE]) {
    // Nobody looked yet which settings are the host's own.
    await recompute({ hostIds: [hostId] });
    host = (await resolution.findHostByIdForUser(hostId, userId)) ?? host;
    own = parseDefaultOverrides(host.defaultOverrides);
  }
  const follows =
    !!own?.[CORE_NAMESPACE] && !own[CORE_NAMESPACE].includes("auth");
  const { row, sudo } = options;
  if (row && row.followed === null) {
    row.followed = follows;
    await createCurrentCredentialChangeRepository().updateHosts([row.id], {
      followed: follows,
    });
  }

  if (host.credentialId !== target || sudo) {
    const update: Record<string, unknown> = { credentialId: target };
    if (follows && target !== change.credentialId) {
      update.defaultOverrides = JSON.stringify(
        applyOverrideChange(own, { own: [AUTH] }),
      );
    }
    if (sudo?.to.password && host.sudoPassword) {
      const { old, next } = sudo.from;
      const wasLogin =
        sudo.isLogin ||
        host.sudoPassword === old.password ||
        host.sudoPassword === next.password;
      if (wasLogin) update.sudoPassword = sudo.to.password;
    }
    await createCurrentHostRepository().updateEncryptedForUser(
      userId,
      hostId,
      update,
    );
  }
  await createCurrentCredentialChangeRepository().moveProtocolLogins(
    userId,
    ours(change).filter((id) => id !== target),
    target,
    { id: hostId, username: await userNameOf(change, host) },
  );
  if (row?.followed && target === change.credentialId) {
    await changeHostOverrides([hostId], { inherit: [AUTH] });
  }
  const { SharedHostSecretsManager } =
    await import("../../rbac/shared-host-secrets-manager.js");
  await SharedHostSecretsManager.getInstance().resyncHost(hostId);
  hostLoginChanged(hostId, userId);
}

async function userNameOf(
  change: ChangeRecord,
  host: { username: string | null },
): Promise<string> {
  if (host.username) return host.username;
  return (await saved(change.userId, change.credentialId))?.username ?? "";
}

/**
 * Hands the first credential the new login, once hosts have it. Safe to run
 * again from any point: every step looks at what is there.
 */
export async function swapLogins(
  change: ChangeRecord,
  logins: { old: Login; next: Login },
): Promise<void> {
  if (change.phase === "apart") return;
  // Done before. The first one may have got yet another login since.
  if (change.phase === "swapped" && change.newCredentialId === null) return;
  const { userId, credentialId } = change;
  const changes = createCurrentCredentialChangeRepository();
  const credentials = createCurrentCredentialRepository();
  const resolution = createCurrentHostResolutionRepository();

  if (change.phase === "moving") {
    const first = await saved(userId, credentialId);
    const uses = await changes.countUses(credentialId, userId);
    const left = await resolution.listHostsUsingCredentialForUser(
      userId,
      credentialId,
    );
    if (
      !first ||
      !sameLogin(loginOf(first), logins.old) ||
      uses.others > 0 ||
      // Those can't be given another credential.
      left.some((host) => hostLock(host.id))
    ) {
      change.phase = "apart";
      await changes.update(change.id, { phase: "apart" });
      return;
    }
    if (uses.own > 0) {
      const target = await secondLogin(change, "old", logins.old);
      const rows = await changes.listHosts(change.id);
      for (const host of left) {
        await setHostLogin(change, host.id, target, {
          row: rows.find((row) => row.hostId === host.id),
        });
      }
      await changes.moveProtocolLogins(userId, [credentialId], target);
    }
    // Nothing points at the first one any more, so it can change. Written
    // before it does: from here a restart finishes the swap.
    change.phase = "swapped";
    await changes.update(change.id, { phase: "swapped" });
  }

  const first = await saved(userId, credentialId);
  if (!first) return;
  if (!sameLogin(loginOf(first), logins.next)) {
    await credentials.updateEncryptedForUser(
      userId,
      credentialId,
      secretColumns(logins.next),
    );
  }
  if (change.newCredentialId) {
    const moved = await resolution.listHostsUsingCredentialForUser(
      userId,
      change.newCredentialId,
    );
    const rows = await changes.listHosts(change.id);
    for (const host of moved) {
      if (hostLock(host.id)) continue;
      await setHostLogin(change, host.id, credentialId, {
        row: rows.find((row) => row.hostId === host.id),
      });
    }
    await changes.moveProtocolLogins(
      userId,
      [change.newCredentialId],
      credentialId,
    );
    await dropSecondLogin(change, "new");
  }
  const { SharedHostSecretsManager } =
    await import("../../rbac/shared-host-secrets-manager.js");
  await SharedHostSecretsManager.getInstance().resyncHostsForCredential(
    credentialId,
    userId,
  );
  const { SharedCredentialSecretsManager } =
    await import("../../rbac/shared-credential-secrets-manager.js");
  await SharedCredentialSecretsManager.getInstance().resyncCredential(
    credentialId,
    userId,
  );
}

/** Deletes a second credential no host uses. True when it is gone. */
export async function dropSecondLogin(
  change: ChangeRecord,
  side: Side,
): Promise<boolean> {
  const column = side === "new" ? "newCredentialId" : "oldCredentialId";
  const id = change[column];
  if (id === null) return true;
  const changes = createCurrentCredentialChangeRepository();
  const uses = await changes.countUses(id, change.userId);
  if (uses.own + uses.others > 0) return false;
  await deleteOwnedCredential(change.userId, id, { mode: "forGood" });
  change[column] = null;
  await changes.update(change.id, { [column]: null });
  return true;
}
