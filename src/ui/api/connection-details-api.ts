import { sshHostApi } from "@/api/client";
import type { ConnectionDetails } from "@/types/connection-details";

/** The caller's open connections to a host, newest first. */
export async function getConnectionDetails(
  hostId: number,
): Promise<ConnectionDetails[]> {
  return (
    await sshHostApi.get<ConnectionDetails[]>(
      `/db/host/${hostId}/connection-details`,
    )
  ).data;
}
