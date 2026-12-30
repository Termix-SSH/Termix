import type { PluginVerifiedIdentity } from "../plugins/sdk/backend.js";

export { LoginMethodError } from "../plugins/sdk/backend.js";

/** The logout claims a login carried, stored as sessions.external_session_ref. */
export interface ExternalSessionRef {
  providerId?: number | null;
  sub?: string | null;
  sid?: string | null;
  /** The login method that made the session, for its logoutRedirect. */
  methodId?: string | null;
}

/**
 * Reads what a provider's claim points at: null when it gives no picture
 * Termix takes, and a throw when it can not be had right now.
 */
export type PictureLoader = () => Promise<Buffer | null>;

/**
 * What a sign in says about pictures: a loader, null when it names none, and
 * nothing at all when this kind of sign in knows no pictures.
 */
export interface SignInPicture {
  picture?: PictureLoader | null;
}

/** Extra fields core's own methods may set. Plugins never see these. */
interface CoreIdentityExtras extends SignInPicture {
  /**
   * The identifier a 2.8 install kept for the user ("ldap:<provider>:<id>",
   * "github:<provider>:<id>" or a bare OIDC subject). Only checked against
   * the allowed-users list.
   */
  legacyIdentifier?: string;
  /** Kept on the session for an identity provider's back-channel logout. */
  externalSession?: ExternalSessionRef | null;
  /** Provider group to role mapping, applied on every login. */
  roleSync?: { desired: string[]; managed: string[] };
  /** Shown when the user's data key cannot be unlocked by this method. */
  unlockError?: string;
  /** Username the login rate limiter counted, cleared on success. */
  rateLimitUsername?: string;
}

export type VerifiedIdentity = PluginVerifiedIdentity & CoreIdentityExtras;

/** What a login needs to remember while it waits for a second factor. */
export interface PendingLogin {
  userId: string;
  methodId: string;
  rememberMe: boolean;
  externalSession?: ExternalSessionRef | null;
  /** Login policy that applied when the login paused. */
  allowRememberDevice?: boolean;
  maxSessionSeconds?: number | null;
  idleTimeoutSeconds?: number | null;
  /** The name whose wrong tries this login clears once it is through. */
  rateLimitUsername?: string;
  /** Everything of this user was signed out since. */
  ended?: boolean;
}
