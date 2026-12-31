/** Session types that let a second viewer in. */
export const SHARE_PROTOCOLS = [
  "ssh",
  "rdp",
  "vnc",
  "ard",
  "telnet",
  "rustdesk",
] as const;

export type ShareProtocol = (typeof SHARE_PROTOCOLS)[number];
export type SharePermission = "read-only" | "read-write";

/** A share the caller made that still works. */
export interface ActiveShare {
  id: string;
  hostId: number;
  sessionId: string;
  protocol: ShareProtocol;
  shareType: "link" | "user";
  targetUserId: string | null;
  targetUsername: string | null;
  permissionLevel: SharePermission;
  hasPassword: boolean;
  createdAt: string;
  expiresAt: string;
  /** How many people are in it right now. */
  watching: number;
  /** Their user names, or the address of someone with the link. */
  viewers: string[];
}

export interface CreatedShare {
  shareId: string;
  /** Only ever returned here, the server keeps a hash. Null for a user share. */
  linkToken: string | null;
  expiresAt: string;
}

/** What a viewer needs to open the session. Nothing about the host. */
export interface ResolvedShare {
  protocol: ShareProtocol;
  permissionLevel: SharePermission;
  /** Opens one socket, once, within a minute. */
  token: string;
}

/** A session someone else shared with the caller. */
export interface IncomingShare {
  shareId: string;
  protocol: ShareProtocol;
  hostName: string;
  sharedByUsername: string;
  permissionLevel: SharePermission;
  expiresAt: string;
}
