// How a refused SSH host key shows up in an error message. Core names the
// reason ("not trusted yet" or "has changed"). When it can't, ssh2's own
// "verification failed" comes through.

const REFUSED =
  /verification failed|host's key (is not trusted yet|has changed)/i;
const UNVERIFIED = /host's key is not trusted yet/i;
const NAMED = /host's key/i;

const PLAIN_TEXT =
  "SSH host key has changed. For security, please open a Terminal connection to this host first to verify and accept the new key fingerprint.";

export function isHostKeyRefusal(message: string): boolean {
  return REFUSED.test(message);
}

/** "unverified": no key saved for the host yet. "changed": it differs. */
export function hostKeyRefusalReason(
  message: string,
): "unverified" | "changed" {
  return UNVERIFIED.test(message) ? "unverified" : "changed";
}

/** What to tell the user: core's own words when it gave them. */
export function hostKeyRefusalText(message: string): string {
  return NAMED.test(message) ? message : PLAIN_TEXT;
}
