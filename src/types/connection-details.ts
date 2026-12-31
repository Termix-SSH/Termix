/** What one open SSH connection agreed on and how it got there. */
export interface ConnectionDetails {
  id: string;
  hostId: number | null;
  /** What the connection is for, like "terminal" or "file-manager". */
  purpose: string;
  since: string;
  address: string;
  port: number;
  username: string;
  serverVersion: string;
  keyExchange: string;
  hostKeyAlgorithm: string;
  hostKeyFingerprint: string;
  cipher: DirectionPair;
  /** Empty when the cipher checks integrity itself. */
  mac: DirectionPair;
  compression: DirectionPair;
  /** Methods that signed in, in order. */
  login: string[];
  /** Every stop before the host, first one first. */
  path: ConnectionHop[];
}

export interface DirectionPair {
  toServer: string;
  toClient: string;
}

export interface ConnectionHop {
  kind: "jump" | "proxy" | "provided";
  name: string;
  /** Empty for a stop the user has no access to. */
  address: string;
  port: number | null;
  login: string[];
}
