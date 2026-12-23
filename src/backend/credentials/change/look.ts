/** Signs in to a host as it is and says what a change would run into. */
import { resolveConnectHost } from "../../hosts/connect/connect-host.js";
import { loginsFor, refuseHost, type HostReason } from "./change-host.js";
import { planChange } from "./eligible.js";
import { loginOf } from "./logins.js";
import { RemoteLogin } from "./remote.js";
import { signIn } from "./sign-in.js";
import { RemoteError, type ChangeKind, type Login } from "./types.js";

/**
 * - lockout: wrong logins lock the account for a while.
 * - second-step: the server asks some people for more than one step.
 * - open-home: others can write to the home folder, so its keys may not count.
 * - no-root: the account has to change its password by itself.
 * - old-key-elsewhere: the old key is not in a file Termix can clean up.
 */
export type HostWarning =
  "lockout" | "second-step" | "open-home" | "no-root" | "old-key-elsewhere";

export interface HostLook {
  /** Why this host can't be changed. Null when nothing stands in the way. */
  reason: HostReason | null;
  warnings: HostWarning[];
}

/** Null when the host does not use this credential. Changes nothing. */
export async function lookAtHost(
  userId: string,
  credentialId: number,
  hostId: number,
  to: ChangeKind,
): Promise<HostLook | null> {
  const plan = await planChange(userId, credentialId, to);
  const planned = plan?.hosts.find((host) => host.id === hostId);
  if (!planned) return null;
  const no = (reason: HostReason): HostLook => ({ reason, warnings: [] });
  if (planned.block) return no(planned.block);

  const host = await resolveConnectHost(hostId, userId);
  const next: Login = {
    kind: to,
    password: null,
    key: null,
    keyPassword: null,
    publicKey: null,
  };
  const logins = loginsFor(host, {
    old: loginOf({
      password: host.password,
      key: host.key ? String(host.key) : null,
      keyPassword: host.keyPassword,
    }),
    next,
  });
  const open = await signIn(host, logins.old, userId);
  if (open.ok === false) return no(`old-${open.reason}`);
  try {
    const sudo = (host.sudoPassword as string | null) || logins.old.password;
    const remote = await RemoteLogin.open(open.client, sudo);
    const facts = await remote.inspect(next, logins.old);
    const warnings: HostWarning[] = [];
    if (facts.lockout) warnings.push("lockout");
    if (facts.secondStep) warnings.push("second-step");
    if (to === "key" && facts.openHome) warnings.push("open-home");
    if (to === "password" && !facts.root) warnings.push("no-root");
    if (logins.old.kind === "key" && !facts.hasOldKey) {
      warnings.push("old-key-elsewhere");
    }
    return { reason: refuseHost(facts, logins), warnings };
  } catch (error) {
    if (error instanceof RemoteError) return no(error.reason);
    throw error;
  } finally {
    open.close();
  }
}
