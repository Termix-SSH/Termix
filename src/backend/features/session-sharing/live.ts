import { runAsActor } from "../../plugins/actor.js";
import { getServiceImplementation } from "../../plugins/service-registry.js";

interface LiveSession {
  id: string;
  userId: string;
  hostId: number;
  hostName: string;
  isConnected: boolean;
}

/** sessions.live, one provider per session type. */
interface LiveSessions {
  getSession(sessionId: string): LiveSession | null;
  ownerEndSession(sessionId: string, reason: string): Promise<void>;
  /** Remote desktop only: a display token that carries a viewer's ticket. */
  createViewerToken?(
    sessionId: string,
    readOnly: boolean,
    ticket: string,
  ): Promise<string>;
}

const provider = (protocol: string) =>
  getServiceImplementation<LiveSessions>("sessions.live", "^1.0.0", protocol);

/** A connected session, or null when it ended or its type is off. */
export function liveSession(
  protocol: string,
  sessionId: string,
): LiveSession | null {
  const session = provider(protocol)?.getSession(sessionId);
  return session?.isConnected ? session : null;
}

/** What opens the session's socket for one viewer. */
export async function viewerToken(
  share: {
    protocol: string;
    sessionId: string;
    ownerUserId: string;
    permissionLevel: string;
  },
  ticket: string,
): Promise<string> {
  if (share.protocol === "ssh") return ticket;
  const live = provider(share.protocol);
  if (!live?.createViewerToken) throw new Error("No session provider");
  // The owner is the one letting this viewer in.
  return runAsActor(share.ownerUserId, "request", () =>
    live.createViewerToken!(
      share.sessionId,
      share.permissionLevel !== "read-write",
      ticket,
    ),
  );
}

export async function endSession(
  protocol: string,
  sessionId: string,
): Promise<void> {
  await provider(protocol)?.ownerEndSession(
    sessionId,
    "Session ended by owner",
  );
}
