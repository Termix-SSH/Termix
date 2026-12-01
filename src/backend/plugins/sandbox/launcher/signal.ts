/**
 * Signals core or a plugin, which run as other users. Without CAP_KILL the
 * launcher's own kill fails with EPERM, so it then sends the signal as the
 * process's own user (the launcher keeps SETUID and SETGID for starting
 * plugins). A stop request or a force kill therefore always lands.
 */
import { spawnSync, type ChildProcess } from "node:child_process";

export interface Owner {
  uid: number;
  gid: number;
}

export type KillAs = (
  pid: number,
  signal: NodeJS.Signals,
  owner: Owner,
) => void;

const killAsOwner: KillAs = (pid, signal, owner) => {
  spawnSync(
    process.execPath,
    ["-e", `process.kill(${pid}, ${JSON.stringify(signal)})`],
    { uid: owner.uid, gid: owner.gid, stdio: "ignore", timeout: 5000 },
  );
};

export function signalProcess(
  child: ChildProcess,
  signal: NodeJS.Signals,
  owner: Owner,
  killAs: KillAs = killAsOwner,
): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  if (child.kill(signal)) return;
  try {
    killAs(child.pid, signal, owner);
  } catch {
    // Already gone.
  }
}
