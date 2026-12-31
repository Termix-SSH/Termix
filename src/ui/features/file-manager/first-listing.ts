import { asHttpError } from "./lib/http-error";
import { getErrorMessage } from "@/lib/error-message";
import { listSSHFiles } from "./api/ssh-file-operations-api";

const RETRY_DELAYS = [500, 1000, 2000, 3000];

function sessionWasReplaced(error: unknown): boolean {
  const data = asHttpError(error).response?.data as
    { error?: string } | undefined;
  return (data?.error || getErrorMessage(error, "")).includes(
    "SSH connection not established",
  );
}

/**
 * The first listing after connecting. Another tab or device that opens the
 * same host replaces the session, so wait for the new one and list again.
 */
export async function listAfterConnect(
  sessionId: string,
  path: string,
  delays: number[] = RETRY_DELAYS,
): ReturnType<typeof listSSHFiles> {
  for (const delay of delays) {
    try {
      return await listSSHFiles(sessionId, path);
    } catch (error) {
      if (!sessionWasReplaced(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return listSSHFiles(sessionId, path);
}
