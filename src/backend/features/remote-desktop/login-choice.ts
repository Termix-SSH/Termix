import { resolveRdpDomain } from "./rdp-settings.js";
import type { RemoteProtocol } from "./retired-options.js";

interface SavedLogin {
  authType: string;
  username: string;
  password: string;
  fields: Record<string, string>;
}

export type SessionLogin =
  | { ask: { username: string; domain: string } }
  | { username: string; password: string; domain: string };

const CAN_ASK: RemoteProtocol[] = ["rdp", "vnc", "ard"];

/** What signs a session in: the saved login, or what was typed for it. */
export function sessionLogin(
  protocol: RemoteProtocol,
  auth: SavedLogin,
  body: Record<string, unknown>,
): SessionLogin {
  const stored = auth.fields.domain ?? "";
  // A saved credential that holds a user name and no password.
  const empty =
    auth.authType === "credential" &&
    !auth.password &&
    CAN_ASK.includes(protocol);
  const answered =
    body.promptedPassword !== undefined || body.promptedDomain !== undefined;
  // Older clients do not say they can ask, so they connect as before.
  if (empty && !answered && body.canAsk === true) {
    return { ask: { username: auth.username, domain: stored } };
  }

  const prompted =
    (protocol === "rdp" && auth.authType === "none") || (empty && answered);
  // A RustDesk device says itself when it wants another password.
  const retried = protocol === "rustdesk" && !!body.promptedPassword;
  return {
    username: prompted
      ? String(body.promptedUsername || (empty ? auth.username : ""))
      : auth.username,
    password:
      prompted || retried ? String(body.promptedPassword || "") : auth.password,
    domain: resolveRdpDomain(
      prompted ? "none" : auth.authType,
      body.promptedDomain,
      stored,
    ),
  };
}
