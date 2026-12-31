export interface LdapConfig {
  host: string;
  port: number;
  /** LDAPS: TLS from the first byte. */
  useTLS: boolean;
  /** Plain port, switched to TLS before anything is sent. */
  startTLS?: boolean;
  /** PEM CA certificates to trust instead of the system store. */
  tlsCaCert?: string;
  /** Skips certificate checks. Only for a lab directory you trust. */
  tlsSkipVerify?: boolean;
  bindDN: string;
  bindPassword: string;
  userSearchBase: string;
  userSearchFilter: string;
  usernameAttribute: string;
  groupSearchBase?: string;
  /** Finds a user's groups. {{dn}} is the user's DN, {{username}} the name. */
  groupFilter?: string;
  adminGroup?: string;
  /** Termix roles every user from this directory gets, comma separated. */
  defaultRoles?: string;
  /** One "group:role" per line, the group as a cn or DN. */
  roleMap?: string;
  allowedUsers?: string;
}

export interface ProviderRow {
  id: number;
  name: string;
  enabled: boolean;
  displayOrder: number;
  config: string;
  createdAt: string;
  updatedAt: string;
}
