export type ChangeKind = "password" | "key";

/** One login: what it takes to sign in, without the user name. */
export interface Login {
  kind: ChangeKind;
  password: string | null;
  /** The private key as ssh2 reads it, and its public line. */
  key: string | null;
  keyPassword: string | null;
  publicKey: string | null;
}

/** A public key without its comment. */
export interface KeyParts {
  type: string;
  body: string;
}

export const NO_KEY: KeyParts = { type: "", body: "" };

export function keyParts(publicKey: string | null | undefined): KeyParts {
  const [type = "", body = ""] = (publicKey ?? "").trim().split(/\s+/);
  return { type, body };
}

/** What a look at the host found. Nothing was changed for it. */
export interface HostFacts {
  platform: "posix" | "windows";
  os: string;
  user: string;
  /** How this login gets root: itself, sudo, sudo with a password, or not. */
  root: "root" | "sudo" | "password" | "";
  /** The account is in the host's own user list, not a directory. */
  local: boolean;
  /** The new key is there already. */
  hasNewKey: boolean;
  /** The old key is in a file Termix can read. */
  hasOldKey: boolean;
  keysOff: boolean;
  keysWritable: boolean;
  /** The server or its login rules ask for more than one step. */
  secondStep: boolean;
  /** The server takes passwords. Null when its settings can't be read. */
  passwordLogin: boolean | null;
  /** Wrong logins lock the account. */
  lockout: boolean;
  /** Days before a password can be changed again. */
  minDays: number;
  /** Others can write to the home folder, so the server ignores its keys. */
  openHome: boolean;
  canSetPassword: boolean;
}

/** Why a script on the host stopped. */
export type RemoteFailure =
  | "keys-write"
  | "keys-off"
  | "new-key-missing"
  | "policy"
  | "too-soon"
  | "password-tool"
  | "no-root"
  | "no-shell"
  | "timeout";

export class RemoteError extends Error {
  constructor(readonly reason: RemoteFailure) {
    super(`Changing the login failed: ${reason}`);
    this.name = "RemoteError";
  }
}
