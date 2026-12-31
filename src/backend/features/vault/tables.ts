import {
  adoptLegacyTable,
  boolean,
  defineTable,
  id,
  integer,
  refHost,
  refUser,
  text,
  varchar,
} from "../../plugins/sdk/db.js";

/**
 * Certificate profiles: connection settings only, no secrets. A shared
 * profile is visible to every user. Adopted from core's vault_profiles.
 * provider is the kind: "vault", "openbao" or "step-ca". For step-ca,
 * vaultAddr holds the CA URL and sshRole is empty.
 */
export const profiles = adoptLegacyTable(
  "vault_profiles",
  defineTable("profiles", {
    id: id(),
    userId: refUser(),
    name: text().notNull(),
    description: text(),
    folder: text(),
    tags: text(),
    provider: varchar(32).notNull().default("vault"),
    vaultAddr: text().notNull(),
    vaultNamespace: text(),
    oidcMount: text(),
    oidcRole: text(),
    sshMount: text(),
    sshRole: text().notNull(),
    validPrincipals: text(),
    keyType: text(),
    shared: boolean().notNull().default(false),
    syncId: varchar().unique(),
    createdAt: text().notNull().defaultNow(),
    updatedAt: text().notNull().defaultNow(),
    fingerprint: text(),
    provisioner: text(),
    requireUsernamePrincipal: boolean().notNull().default(true),
  }),
);

/**
 * One signed certificate and its ephemeral key per user and profile, sealed
 * for "vault". Adopted from core's vault_tokens. Rows 2.8 wrote were
 * encrypted with the user's data key; they do not unseal and are dropped.
 */
export const tokens = adoptLegacyTable(
  "vault_tokens",
  defineTable(
    "tokens",
    {
      id: id(),
      userId: refUser(),
      profileId: integer().notNull(),
      sshCert: text().notNull(),
      privateKey: text().notNull(),
      createdAt: text().notNull().defaultNow(),
      expiresAt: varchar().notNull(),
      lastUsed: text(),
    },
    {
      uniques: [
        {
          name: "idx_vault_tokens_user_profile",
          columns: ["userId", "profileId"],
        },
      ],
    },
  ),
);

/**
 * The step-ca feature's table: one certificate per user and host, sealed for
 * "step-ca" so certificates the plugin cached still open. Registered under
 * the step-ca id, so it stays p_step_ca_certs.
 */
export const stepCaCerts = defineTable(
  "certs",
  {
    id: id(),
    userId: refUser(),
    hostId: refHost(),
    sshCert: text().notNull(),
    privateKey: text().notNull(),
    email: text(),
    createdAt: text().notNull().defaultNow(),
    expiresAt: varchar().notNull(),
  },
  {
    uniques: [
      { name: "idx_step_ca_certs_user_host", columns: ["userId", "hostId"] },
    ],
  },
);
