import { and, eq } from "drizzle-orm";
import { registerTable } from "../../plugins/data.js";
import { sealForPlugin, unsealForPlugin } from "../../plugins/plugin-seal.js";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { stepCaCerts } from "./tables.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Table = any;
type Drizzle = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** The step-ca plugin's id: its table and sealed values keep it. */
export const STEP_CA_ID = "step-ca";

export interface IssuedCertificate {
  sshCert: string;
  privateKey: string;
}

export type CertStore = ReturnType<typeof createCertStore>;

/**
 * step-ca certificates, one per user and host, in the step-ca plugin's own
 * table and sealed for it, so certificates it cached before still open.
 */
export function createCertStore(ctx: Pick<PluginContext, "db">) {
  const table = registerTable(STEP_CA_ID, stepCaCerts) as Table;
  const client = () => ctx.db.client<Drizzle>();
  const byUserAndHost = (userId: string, hostId: number) =>
    and(eq(table.userId, userId), eq(table.hostId, hostId));

  async function find(userId: string, hostId: number) {
    const rows = await (
      await client()
    )
      .select()
      .from(table)
      .where(byUserAndHost(userId, hostId))
      .limit(1);
    return rows[0] ?? null;
  }

  async function remove(userId: string, hostId: number): Promise<boolean> {
    if (!(await find(userId, hostId))) return false;
    await (await client()).delete(table).where(byUserAndHost(userId, hostId));
    await ctx.db.persist();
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
        await (
          await client()
        )
          .update(table)
          .set(values)
          .where(byUserAndHost(userId, hostId));
      } else {
        await (
          await client()
        )
          .insert(table)
          .values({ userId, hostId, ...values });
      }
      await ctx.db.persist();
    },

    /** The usable certificate, or null. Expired or unreadable rows are deleted. */
    async get(
      userId: string,
      hostId: number,
    ): Promise<(IssuedCertificate & { createdAt: string }) | null> {
      const row = await find(userId, hostId);
      if (!row) return null;
      const expiresAt = new Date(row.expiresAt).getTime();
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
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
