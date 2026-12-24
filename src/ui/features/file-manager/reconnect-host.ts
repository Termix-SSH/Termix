import type { useTranslation } from "@/app-api";
import { connectSSH, getSSHStatus } from "./api/ssh-file-operations-api";
import { hostLogin } from "./connect-login";
import type { SSHHost } from "./host-types";

/** Signs in again when the server let the session go. */
export async function reconnectHost(
  sessionId: string,
  host: SSHHost,
  t: ReturnType<typeof useTranslation>["t"],
): Promise<void> {
  if ((await getSSHStatus(sessionId)).connected) return;
  const result = await connectSSH(sessionId, hostLogin(host));
  // SFTP says it in the status, the other protocols in success.
  if (result.status !== "success" && !result.success)
    throw new Error(t("fileManager.failedToReconnectSSH"));
}
