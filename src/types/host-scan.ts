/** Find on network, as the server sends it and the screen draws it. */

export type ScanProtocol = "ssh" | "rdp" | "vnc";

export interface ScanPort {
  port: number;
  /** Null when the port is open but speaks none of the three. */
  protocol: ScanProtocol | null;
  banner: string | null;
}

export interface ScanRow {
  address: string;
  name: string | null;
  ports: ScanPort[];
  /** The saved host at this address and one of these ports. */
  saved: { id: number; name: string } | null;
}

export type ScanState = "running" | "done" | "stopped" | "failed";

/** Why a scan failed or was refused. Each has a text under `networkScan.error`. */
export type ScanError =
  | "invalidRange"
  | "ipv4Only"
  | "tooLarge"
  | "blockedRange"
  | "publicRange"
  | "invalidPorts"
  | "busy"
  | "tooMany"
  | "noAccess"
  | "connectFailed"
  | "forwardingRefused"
  | "connectionLost"
  | "failed";

export interface ScanRun {
  state: ScanState;
  error: ScanError | null;
  range: string;
  ports: number[];
  viaHostId: number | null;
  /** Ports tried, out of all there are to try. */
  done: number;
  total: number;
  rows: ScanRow[];
}

export interface ScanInfo {
  /** Private networks the server is on. */
  suggestions: string[];
  /** Those are a container's networks, not the machine's. */
  inContainer: boolean;
  allowPublic: boolean;
  run: ScanRun | null;
}

export interface ScanAddResult {
  added: number;
  skipped: number;
  failed: number;
}
