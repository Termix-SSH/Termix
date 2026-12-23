/**
 * A host's SSH connection options, as core's connect pipeline reads them
 * (`ssh_data.ssh_options`). Shared by the backend and frontend host records.
 */
export interface HostSshOptions {
  /** Seconds between keepalive packets. */
  keepaliveInterval?: number;
  /** Missed keepalives before the connection is dropped. */
  keepaliveCountMax?: number;
  /** Offer older key exchange, cipher and MAC algorithms. On unless false. */
  allowLegacyAlgorithms?: boolean;
  /** Agent auth: the agent socket to use instead of the default. */
  agentSocketPath?: string | null;
  /** Agent auth: the key comment or fingerprint to offer first. */
  agentIdentity?: string | null;
  /** Forward the agent (or the host's key) into the session. */
  agentForwarding?: boolean;
  /**
   * Ask the person before a server uses the forwarded agent. Unset on hosts
   * from before there was a choice, which don't ask.
   */
  agentAsk?: boolean;
  /** Variables exported into an interactive session. */
  environmentVariables?: Array<{ key: string; value: string }>;
  /**
   * Which address of a host name to dial. Unset prefers IPv4. Only applies
   * when core resolves the name itself (no jump host or proxy).
   */
  ipFamily?: HostIpFamily;
}

export type HostIpFamily = "ipv4" | "ipv6" | "prefer-ipv6" | "prefer-ipv4";
