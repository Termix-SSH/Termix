export interface VaultCipher {
  id: string;
  type: number;
  organizationId?: string | null;
  folderId?: string | null;
  deletedDate?: string | null;
  key?: string | null;
  name?: string | null;
  notes?: string | null;
  login?: {
    username?: string | null;
    password?: string | null;
    totp?: string | null;
    uris?: Array<{ uri?: string | null }> | null;
  } | null;
  sshKey?: {
    privateKey?: string | null;
    publicKey?: string | null;
  } | null;
  fields?: Array<{ name?: string | null; value?: string | null }> | null;
}

export interface VaultSync {
  profile?: {
    privateKey?: string | null;
    organizations?: Array<{ id?: string; key?: string | null }> | null;
  };
  folders?: Array<{ id?: string; name?: string | null }> | null;
  ciphers?: VaultCipher[] | null;
}

export interface SymmetricKey {
  enc: Buffer;
  mac: Buffer;
}

/** A synced vault and the key that opens it. */
export interface OpenVault {
  sync: VaultSync;
  userKey: Buffer;
}
