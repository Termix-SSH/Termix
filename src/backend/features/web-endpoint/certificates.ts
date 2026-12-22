import type { PluginContext } from "../../plugins/sdk/backend.js";

/**
 * The certificates a person accepted, one per page of a host. Another
 * certificate on that page is asked about again.
 */
export function createCertificateStore(kv: PluginContext["kv"]) {
  const keyOf = (userId: string) => `certificates:${userId}`;
  const read = async (userId: string) =>
    ((await kv.get(keyOf(userId))) ?? {}) as Record<string, string>;
  const page = (hostId: number, endpointId: string) =>
    `${hostId}:${endpointId}`;

  return {
    async accepted(
      userId: string,
      hostId: number,
      endpointId: string,
    ): Promise<string | null> {
      return (await read(userId))[page(hostId, endpointId)] ?? null;
    },
    async accept(
      userId: string,
      hostId: number,
      endpointId: string,
      fingerprint: string,
    ): Promise<void> {
      await kv.set(keyOf(userId), {
        ...(await read(userId)),
        [page(hostId, endpointId)]: fingerprint,
      });
    },
  };
}
