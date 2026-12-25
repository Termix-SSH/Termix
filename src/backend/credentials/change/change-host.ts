/**
 * Changes the login of one host. The old connection stays open to the end,
 * and what a host is said to have always comes from signing in to it.
 *
 * State is written before each thing that touches the host:
 * waiting -> changing -> (removing) -> done, or kept when the old login is
 * still the one, or unsure when neither could be checked.
 */
import {
  createCurrentCredentialChangeRepository,
  createCurrentHostResolutionRepository,
} from "../../database/repositories/factory.js";
import type {
  ChangeHostRecord,
  ChangeRecord,
} from "../../database/repositories/credential-change-repository.js";
import { resolveConnectHost } from "../../hosts/connect/connect-host.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";
import { authLogger } from "../../logging/logger.js";
import { hostBlock, type HostBlock } from "./eligible.js";
import { belongsTo, loginOf, pointHost, sameLogin } from "./logins.js";
import { RemoteLogin } from "./remote.js";
import { saysNo, signIn, type SignIn, type SignInFailure } from "./sign-in.js";
import {
  RemoteError,
  type HostFacts,
  type Login,
  type RemoteFailure,
} from "./types.js";

export type HostState =
  "waiting" | "changing" | "removing" | "done" | "kept" | "unsure";

/** Why a host kept its login, or what is left to do on one that is done. */
export type HostReason =
  | HostBlock
  | RemoteFailure
  | `old-${SignInFailure}`
  | `new-${SignInFailure}`
  | "no-passwords"
  | "open-home"
  | "neither"
  | "interrupted"
  // The old key works, but the account's password may not be what it was.
  | "password-changed"
  | "error"
  // On hosts that are done.
  | "already"
  | "old-key-left"
  | "old-key-elsewhere";

export interface Logins {
  old: Login;
  next: Login;
}

export type HostRows = [ChangeHostRecord, ...ChangeHostRecord[]];

/** After these the password on the host is still the one it had. */
const LEFT_ALONE = new Set<HostReason>([
  "policy",
  "too-soon",
  "password-tool",
  "no-root",
]);

/** Waits before trying again. A server may shut an address out for a while. */
let retryWaits = [4_000, 16_000];
/** Test seam. */
export function setRetryWaits(waits: number[]): void {
  retryWaits = waits;
}

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Tries again only while the host gave no answer about the login. */
async function signInPatiently(
  host: SshConnectHost,
  login: Login,
  userId: string,
): Promise<SignIn> {
  let answer = await signIn(host, login, userId);
  for (const wait of retryWaits) {
    if (answer.ok !== false) break;
    if (saysNo(answer.reason) || answer.reason === "open") break;
    await later(wait);
    answer = await signIn(host, login, userId);
  }
  return answer;
}

async function works(
  host: SshConnectHost,
  login: Login,
  userId: string,
): Promise<SignInFailure | null> {
  const answer = await signInPatiently(host, login, userId);
  if (answer.ok === false) return answer.reason;
  answer.close();
  return null;
}

/** A key login keeps the password the host has next to it. */
export function loginsFor(host: SshConnectHost, logins: Logins): Logins {
  if (logins.old.kind !== "key") return logins;
  const password = host.password || null;
  return {
    old: { ...logins.old, password },
    next:
      logins.next.kind === "key" ? { ...logins.next, password } : logins.next,
  };
}

/** What makes a change on this host pointless or unsafe, if anything. */
export function refuseHost(
  facts: HostFacts,
  logins: Logins,
): HostReason | null {
  if (logins.next.kind === "key") {
    if (facts.keysOff) return "keys-off";
    if (!facts.keysWritable) return "keys-write";
    return null;
  }
  if (!facts.canSetPassword) return "password-tool";
  // A directory account: the password is not the host's to change.
  if (!facts.local) return "directory";
  if (facts.passwordLogin === false) return "no-passwords";
  if (!facts.root) {
    if (!logins.old.password) return "no-root";
    // Without root the old one could not be put back for that long.
    if (facts.minDays > 0) return "too-soon";
  }
  return null;
}

/** Works on one machine. The rows are its entries in Termix. */
export class HostChange {
  private readonly changes = createCurrentCredentialChangeRepository();

  constructor(
    private readonly change: ChangeRecord,
    private readonly rows: HostRows,
    private readonly logins: Logins,
  ) {}

  private get userId(): string {
    return this.change.userId;
  }

  private async mark(
    state: HostState,
    reason: HostReason | null = null,
    more: { hadNewKey?: boolean } = {},
  ): Promise<void> {
    const values = { state, reason, ...more };
    await this.changes.updateHosts(
      this.rows.map((row) => row.id),
      values,
    );
    for (const row of this.rows) Object.assign(row, values);
  }

  private async point(side: "new" | "old", sudoIsLogin = false): Promise<void> {
    for (const row of this.rows) {
      await pointHost(this.change, row, side, this.logins, sudoIsLogin);
    }
  }

  /** The host as it connects now, when it still has a login of this change. */
  private async host(): Promise<SshConnectHost | HostBlock> {
    for (const row of this.rows) {
      const block = await hostBlock(
        this.userId,
        row.hostId,
        this.logins.old.kind,
        this.logins.next.kind,
      );
      if (block) return block;
      const stored =
        await createCurrentHostResolutionRepository().findHostByIdForUser(
          row.hostId,
          this.userId,
        );
      if (!belongsTo(this.change, stored?.credentialId ?? null)) {
        return "own-login";
      }
    }
    const host = await resolveConnectHost(this.rows[0].hostId, this.userId);
    // What it really signs in with, like a login kept on this desktop.
    const held = loginOf({
      password: host.password,
      key: host.key ? String(host.key) : null,
      keyPassword: host.keyPassword,
    });
    const { old, next } = this.logins;
    return sameLogin(held, old) || sameLogin(held, next) ? host : "own-login";
  }

  async run(): Promise<HostState> {
    try {
      const host = await this.host();
      if (typeof host === "string") await this.mark("kept", host);
      else await this.changeLogin(host);
    } catch (error) {
      authLogger.error("Changing the login of a host failed", error, {
        operation: "credential_change_host",
        hostId: this.rows[0].hostId,
      });
      // Nothing was done to a host that is still waiting.
      if (this.rows[0].state === "waiting") {
        await this.mark("kept", "error").catch(() => undefined);
      } else {
        // When even this can't be saved, the row on disk still says that
        // the host was in the middle, and the next round looks again.
        await this.settle().catch(() => undefined);
      }
    }
    return this.rows[0].state as HostState;
  }

  private async changeLogin(host: SshConnectHost): Promise<void> {
    const { old, next } = loginsFor(host, this.logins);
    const open = await signIn(host, old, this.userId);
    if (open.ok === false) {
      // The same machine may be in Termix twice, or share its home folder.
      if (
        open.reason === "refused" &&
        (await works(host, next, this.userId)) === null
      ) {
        await this.point("new");
        return this.mark("done", "already");
      }
      return this.mark("kept", `old-${open.reason}`);
    }
    try {
      const sudo =
        typeof host.sudoPassword === "string" && host.sudoPassword
          ? host.sudoPassword
          : old.password;
      const remote = await RemoteLogin.open(open.client, sudo);
      const facts = await remote.inspect(next, old);
      const refused = refuseHost(facts, { old, next });
      if (refused) return await this.mark("kept", refused);

      await this.mark("changing", null, { hadNewKey: facts.hasNewKey });
      let failed: HostReason | null = null;
      // Whether the old password may be gone from the host.
      let replaced = next.kind === "password";
      try {
        if (next.kind === "key") await remote.addKey(next, old);
        else await remote.setPassword(next.password!, old.password);
      } catch (error) {
        failed = error instanceof RemoteError ? error.reason : "error";
        if (LEFT_ALONE.has(failed)) replaced = false;
      }
      // Asked of the server, whatever the script said about itself.
      if (failed === null) {
        const answer = await works(host, next, this.userId);
        if (answer === null) {
          await this.point("new", facts.root === "password" && !old.password);
          return await this.dropOldKey(host, remote, { old, next }, facts);
        }
        failed =
          facts.openHome && next.kind === "key" ? "open-home" : `new-${answer}`;
      }
      await this.undo(host, remote, { old, next }, facts, failed, replaced);
    } finally {
      open.close();
    }
  }

  /** The new login works. Takes out the old key, and only that one. */
  private async dropOldKey(
    host: SshConnectHost,
    remote: RemoteLogin,
    { old, next }: Logins,
    facts: HostFacts,
  ): Promise<void> {
    if (old.kind !== "key") return this.mark("done");
    await this.mark("removing");
    const keep = next.kind === "key" ? next : null;
    let gone: boolean;
    try {
      gone = await remote.dropKey(old, keep);
    } catch {
      return this.mark("done", "old-key-left");
    }
    if (gone) {
      const answer = await works(host, next, this.userId);
      if (answer !== null && saysNo(answer)) {
        // The new login only worked next to the old key.
        await remote.addKey(old, next);
        await this.point("old");
        return this.undo(
          host,
          remote,
          { old, next },
          facts,
          `new-${answer}`,
          next.kind === "password",
        );
      }
    }
    // It was not in a file Termix can see, or it was taken out before.
    const stays = !gone && (await works(host, old, this.userId)) === null;
    return this.mark("done", stays ? "old-key-elsewhere" : null);
  }

  /** Puts the old login back and signs in with it before saying so. */
  private async undo(
    host: SshConnectHost,
    remote: RemoteLogin,
    { old, next }: Logins,
    facts: HostFacts,
    reason: HostReason,
    replaced: boolean,
  ): Promise<void> {
    let why = reason;
    if (next.kind === "key") {
      if (!facts.hasNewKey) {
        await remote
          .dropKey(next, facts.hasOldKey ? old : null)
          .catch(() => undefined);
      }
    } else if (replaced) {
      try {
        await remote.restorePassword(next.password!, old.password);
      } catch {
        if (old.kind === "key") why = "password-changed";
      }
    }
    const answer = await works(host, old, this.userId);
    if (answer === null) return this.mark("kept", why);
    if ((await works(host, next, this.userId)) === null) {
      // It could not be put back, but the new one does work after all.
      await this.point("new");
      return this.mark("done", old.kind === "key" ? "old-key-left" : null);
    }
    return this.mark("unsure", saysNo(answer) ? "neither" : `old-${answer}`);
  }

  /**
   * Finds out which login a host has when the work on it was cut off, by
   * signing in with each. Never more than one try per login that is refused.
   */
  async settle(): Promise<HostState> {
    const host = await this.host().catch(() => "error" as const);
    if (typeof host === "string") {
      // Taken over by hand, or gone: there is nothing left to settle.
      const over = host === "own-login" || host === "gone";
      await this.mark(over ? "kept" : "unsure", host);
      return this.rows[0].state as HostState;
    }
    const { old, next } = loginsFor(host, this.logins);
    const fresh = await signIn(host, next, this.userId);
    if (fresh.ok) {
      try {
        await this.point("new");
        if (old.kind !== "key") {
          await this.mark("done");
        } else {
          const sudo = (host.sudoPassword as string | null) || next.password;
          const remote = await RemoteLogin.open(fresh.client, sudo);
          const facts = await remote.inspect(next, old);
          await this.dropOldKey(host, remote, { old, next }, facts);
        }
      } catch {
        await this.mark("done", old.kind === "key" ? "old-key-left" : null);
      } finally {
        fresh.close();
      }
      return this.rows[0].state as HostState;
    }
    const before = await signIn(host, old, this.userId);
    if (before.ok) {
      try {
        await this.point("old");
        if (next.kind === "key" && !this.rows[0].hadNewKey) {
          const sudo = (host.sudoPassword as string | null) || old.password;
          const remote = await RemoteLogin.open(before.client, sudo);
          await remote.dropKey(next, null);
        }
      } catch {
        // A key that is left behind opens nothing Termix does not know.
      } finally {
        before.close();
      }
      // Nothing is left to put an unknown old password back with.
      const lost = old.kind === "key" && next.kind === "password";
      await this.mark("kept", lost ? "password-changed" : "interrupted");
      return this.rows[0].state as HostState;
    }
    const silent = [fresh, before]
      .map((answer) => (answer.ok === false ? answer.reason : null))
      .find((why) => why && !saysNo(why));
    await this.mark("unsure", silent ? `old-${silent}` : "neither");
    return this.rows[0].state as HostState;
  }
}
