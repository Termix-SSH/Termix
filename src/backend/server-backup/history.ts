/** What the last backups did, and the alerts admins get about them. */

import { createCurrentSettingsRepository } from "../database/repositories/factory.js";
import { sendCoreAlert } from "../notify/core-notify.js";

export const HISTORY_KEY = "server_backup_history";
const KEPT = 10;
const PROBLEM_KEY = "termix:server-backup";

export interface BackupRun {
  at: string;
  trigger: "now" | "schedule";
  name: string | null;
  size: number | null;
  ok: boolean;
  /** A short code the screen has words for */
  problem: string | null;
  /** The copy in the bucket, when one is set up */
  copy: "ok" | "failed" | null;
}

export async function readHistory(): Promise<BackupRun[]> {
  try {
    const value = await createCurrentSettingsRepository().get(HISTORY_KEY);
    const list = JSON.parse(value ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const REASONS: Record<string, string> = {
  noSpace: "There is not enough free space.",
  damaged: "The backup that was written could not be opened again.",
  notChecked: "The backup was written but could not be checked.",
  interrupted: "The server stopped while it was running.",
  busy: "Another backup was still running.",
  passphrase: "The saved passphrase could not be read. Set it again.",
  failed: "The server log says why.",
};

function reason(run: BackupRun): string {
  if (run.copy === "failed") {
    return "It is on the server, but the copy to the bucket failed.";
  }
  return REASONS[run.problem ?? "failed"] ?? REASONS.failed;
}

export async function recordRun(run: BackupRun): Promise<void> {
  const history = await readHistory();
  await createCurrentSettingsRepository().set(
    HISTORY_KEY,
    JSON.stringify([run, ...history].slice(0, KEPT)),
  );
  if (!run.ok) {
    await sendCoreAlert({
      title: "The server backup failed",
      body: `${reason(run)} See Settings, Data.`,
      severity: "warning",
      category: "termix.backup",
      audience: "admins",
      context: { problemKey: PROBLEM_KEY },
    });
  } else if (history[0] && !history[0].ok) {
    await sendCoreAlert({
      title: "Server backups work again",
      body: "The last backup was made and checked.",
      severity: "success",
      category: "termix.backup",
      audience: "admins",
      context: { resolvesKey: PROBLEM_KEY },
    });
  }
}

export async function alertMissed(dueAt: Date): Promise<void> {
  await sendCoreAlert({
    title: "A scheduled server backup was missed",
    body: `The server was not running at ${dueAt.toISOString().slice(0, 16).replace("T", " ")} UTC. The backup runs now.`,
    severity: "warning",
    category: "termix.backup",
    audience: "admins",
  });
}
