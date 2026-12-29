/** Check connection, as the server sends it and the dialog draws it. */

import type { ScanProtocol } from "./host-scan.js";

/** What a result is about. Jump host and proxy are the first stop only. */
export type CheckTarget = "host" | "jump" | "proxy";

export type CheckProtocol = "ssh" | "rdp" | "vnc" | "ard" | "telnet" | "proxy";

export type PortState =
  | "open"
  | "refused"
  | "noAnswer"
  | "unreachable"
  /** The jump host could not look the name up. */
  | "nameUnknown"
  /** The jump host does not forward. */
  | "forwardingRefused";

export interface NameResult {
  kind: "name";
  target: CheckTarget;
  /** `address` is a host saved by address, so there was nothing to look up. */
  state: "found" | "address" | "unknown" | "noAnswer" | "wrongFamily";
  /** Null when the person may not see it. */
  name: string | null;
  addresses: string[];
}

export interface PortResult {
  kind: "port";
  target: CheckTarget;
  protocol: CheckProtocol;
  port: number;
  /** Reached through the jump hosts. */
  through: boolean;
  state: PortState;
  /** Milliseconds per try, null for one that did not open. */
  tries: Array<number | null>;
  /** What spoke on an open port. Null when it was not read. */
  answer: {
    protocol: ScanProtocol | null;
    web: boolean;
    banner: string | null;
    /** Nothing came back at all. */
    silent: boolean;
  } | null;
}

export interface PingResult {
  kind: "ping";
  target: CheckTarget;
  state: "reply" | "none" | "unavailable";
  ms: number | null;
}

export interface PathResult {
  kind: "path";
  target: CheckTarget;
  state: "reached" | "lost" | "unavailable";
  /** Null for a stop that did not answer. */
  hops: Array<string | null>;
}

export type CheckResult = NameResult | PortResult | PingResult | PathResult;

type VerdictCode =
  | "fine"
  | "noPorts"
  | "nameUnknown"
  | "nameServer"
  | "nameFamily"
  | "refused"
  | "filtered"
  | "off"
  | "unreachable"
  | "wrongService"
  | "silent"
  | "flaky"
  | "knock"
  | "jumpFine"
  | "jumpLogin"
  | "jumpForwarding"
  | "jumpMissing"
  | "proxyFine";

export interface CheckVerdict {
  code: VerdictCode;
  target: CheckTarget;
  port?: number;
  protocol?: CheckProtocol;
  /** What answered in place of the expected protocol. */
  found?: ScanProtocol | "web" | "other";
}

/** `through` signs in to the jump hosts, `path` lists the stops on the way. */
export type CheckPart = "base" | "through" | "path";

export interface CheckRun {
  id: string;
  part: CheckPart;
  state: "running" | "done" | "stopped" | "timedOut" | "failed";
  /** The person may connect but not see addresses, so none are in here. */
  hidden: boolean;
  /** The host wants a port knock first, which a check never sends. */
  knock: boolean;
  /** The host is behind jump hosts with no open connection to use. */
  canGoThrough: boolean;
  canTrace: boolean;
  results: CheckResult[];
  verdict: CheckVerdict | null;
}
