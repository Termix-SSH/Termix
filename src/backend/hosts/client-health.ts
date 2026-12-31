import type { Client } from "ssh2";

/** Whether an SSH client can still be handed out. */
export function isClientHealthy(client: Client): boolean {
  try {
    const sock = (
      client as unknown as {
        _sock?: { destroyed?: boolean; writable?: boolean };
      }
    )._sock;
    return !sock || (!sock.destroyed && !!sock.writable);
  } catch {
    return false;
  }
}
