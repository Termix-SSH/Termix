import { and, eq } from "drizzle-orm";
import { registerTable } from "../../plugins/data.js";
import { sealForPlugin, unsealForPlugin } from "../../plugins/plugin-seal.js";
import type { FeatureContext, FeatureTable } from "../types.js";
import { stepCaCerts } from "./tables.js";

/** The step-ca plugin's id: its table and sealed values keep it. */
const STEP_CA_ID = "step-ca";

// Sign in again once a certificate is this close to expiring.
const EXPIRY_SKEW_MS = 60 * 1000;

interface CertRow {
  id: number;
  userId: string;
  hostId: number;
  sshCert: string;
  privateKey: string;
  email: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface IssuedCertificate {
  sshCert: string;
  privateKey: string;
}

export type CertStore = ReturnType<typeof createCertStore>;

/**
 * step-ca certificates, one per user and host, in the step-ca plugin's own
 * table and sealed for it, so certificates it cached before still open.
 */
export function createCertStore(ctx: Pick<FeatureContext, "db">) {
  const table = registerTable(
    STEP_CA_ID,
    stepCaCerts,
  ) as unknown as FeatureTable<CertRow>;
  const byUserAndHost = (userId: string, hostId: number) =>
    and(eq(table.userId, userId), eq(table.hostId, hostId));

  async function find(userId: string, hostId: number) {
    const rows = await ctx.db
      .client()
      .select()
      .from(table)
      .where(byUserAndHost(userId, hostId))
      .limit(1);
    return rows[0] ?? null;
  }

  async function remove(userId: string, hostId: number): Promise<boolean> {
    if (!(await find(userId, hostId))) return false;
    await ctx.db.client().delete(table).where(byUserAndHost(userId, hostId));
    return true;
  }

  return {
    async save(
      userId: string,
      hostId: number,
      certificate: IssuedCertificate,
      expiresAt: Date,
      email?: string,
    ): Promise<void> {
      const values = {
        sshCert: await sealForPlugin(STEP_CA_ID, certificate.sshCert),
        privateKey: await sealForPlugin(STEP_CA_ID, certificate.privateKey),
        email: email ?? null,
        createdAt: new Date().toISOString(),
        expiresAt: expiresAt.toISOString(),
      };
      if (await find(userId, hostId)) {
        await ctx.db
          .client()
          .update(table)
          .set(values)
          .where(byUserAndHost(userId, hostId));
      } else {
        await ctx.db
          .client()
          .insert(table)
          .values({ userId, hostId, ...values });
      }
    },

    /** The usable certificate, or null. Expired or unreadable rows are deleted. */
    async get(
      userId: string,
      hostId: number,
    ): Promise<(IssuedCertificate & { createdAt: string }) | null> {
      const row = await find(userId, hostId);
      if (!row) return null;
      const expiresAt = new Date(row.expiresAt).getTime();
      if (
        !Number.isFinite(expiresAt) ||
        expiresAt - EXPIRY_SKEW_MS <= Date.now()
      ) {
        await remove(userId, hostId);
        return null;
      }
      const sshCert = await unsealForPlugin(STEP_CA_ID, row.sshCert);
      const privateKey = await unsealForPlugin(STEP_CA_ID, row.privateKey);
      // Step CA 1.0.0 stored PKCS8 keys that ssh2 cannot read, so those sign in again.
      if (
        !sshCert ||
        !privateKey ||
        !privateKey.includes("BEGIN OPENSSH PRIVATE KEY")
      ) {
        await remove(userId, hostId);
        return null;
      }
      return { sshCert, privateKey, createdAt: String(row.createdAt) };
    },

    remove,
  };
}
