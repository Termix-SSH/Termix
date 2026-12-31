/**
 * Restarts the server by leaving with a code of its own. Docker and systemd
 * start it again, and so does the desktop app (electron/local-services.cjs).
 */

export const RESTART_EXIT_CODE = 75;

let restart: ((reason: string) => void) | null = null;

export function setRestart(run: (reason: string) => void): void {
  restart = run;
}

export function restartServer(reason: string): void {
  restart?.(reason);
}
