/**
 * Backups that run by themselves: what an admin saved, when the next one is,
 * and the run itself.
 */

import {
  decryptSystemSecret,
  encryptSystemSecret,
} from "../crypto/system-secret-crypto.js";
import {
  createCurrentSavedScheduleRepository,
  createCurrentSettingsRepository,
} from "../database/repositories/factory.js";
import { databaseLogger } from "../logging/logger.js";
import {
  openDestination,
  parseDestination,
  type S3Destination,
} from "../network/s3/destination.js";
import { resolveAudience } from "../plugins/ctx-notify.js";
import {
  savedSchedules,
  type SavedSchedule,
  type ScheduledRun,
} from "../schedule/saved-schedules.js";
import { checkTiming, daily, weekly, type Timing } from "../schedule/timing.js";
import {
  instanceId,
  isBackingUp,
  startBackup,
  takeInterrupted,
  type NewBackup,
} from "./backups.js";
import { alertMissed, recordRun } from "./history.js";
import { assertPassphrase } from "./make-backup.js";
import { BackupProblem } from "./problem.js";
import { copyToBucket } from "./remote-copy.js";

export const SCHEDULE_KEY = "server_backup_schedule";
export const DEFAULT_KEEP = 7;
const KIND = "server-backup";
const ITEM = "server";
/** Later than this, the run counts as missed. */
const MISSED_MS = 60 * 60_000;

export interface ScheduleSettings {
  schedule: "off" | "daily" | "weekly";
  /** Hour of the day in `zone` */
  hour: number;
  zone: string;
  keep: number;
  recordings: boolean;
  outsideKeys: boolean;
  /** Sealed with the key of this server, so runs need nobody */
  passphraseSealed: string | null;
  s3: (S3Destination & { secretSealed: string }) | null;
  savedBy: string | null;
}

export async function readSchedule(): Promise<ScheduleSettings | null> {
  const value = await createCurrentSettingsRepository().get(SCHEDULE_KEY);
  if (!value) return null;
  try {
    return JSON.parse(value) as ScheduleSettings;
  } catch {
    return null;
  }
}

/** Weekly runs are on Sunday. */
export function backupTiming(
  settings: Pick<ScheduleSettings, "schedule" | "hour" | "zone">,
): Timing | null {
  const at = { hour: settings.hour, zone: settings.zone };
  if (settings.schedule === "daily") return daily(at);
  if (settings.schedule === "weekly") return weekly([0], at);
  return null;
}

/** What the screen gets: everything but the secrets. */
export function scheduleView(settings: ScheduleSettings | null) {
  const s3 = settings?.s3;
  return {
    schedule: settings?.schedule ?? "off",
    hour: settings?.hour ?? 3,
    zone: settings?.zone ?? null,
    keep: settings?.keep ?? DEFAULT_KEEP,
    recordings: settings?.recordings ?? false,
    outsideKeys: settings?.outsideKeys ?? false,
    hasPassphrase: !!settings?.passphraseSealed,
    s3: s3
      ? {
          endpoint: s3.endpoint,
          region: s3.region,
          bucket: s3.bucket,
          prefix: s3.prefix,
          pathStyle: s3.pathStyle,
          accessKeyId: s3.accessKeyId,
          ca: s3.ca,
        }
      : null,
  };
}

const integer = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) => {
  const number = Number(value ?? fallback);
  return Number.isInteger(number) && number >= min && number <= max
    ? number
    : null;
};

/** When it runs and how many stay. */
function readTiming(
  body: Record<string, unknown>,
  before: ScheduleSettings | null,
): Pick<ScheduleSettings, "schedule" | "hour" | "zone" | "keep"> {
  const { schedule } = body;
  if (schedule !== "off" && schedule !== "daily" && schedule !== "weekly") {
    throw new BackupProblem("failed", "Choose off, daily or weekly");
  }
  const hour = integer(body.hour, before?.hour ?? 3, 0, 23);
  const keep = integer(body.keep, before?.keep ?? DEFAULT_KEEP, 1, 365);
  if (hour === null) throw new BackupProblem("failed", "Choose an hour");
  if (keep === null) {
    throw new BackupProblem("failed", "Keep between 1 and 365 backups");
  }
  const zone = String(body.zone ?? before?.zone ?? "UTC").slice(0, 64);
  try {
    checkTiming(daily({ hour, zone }));
  } catch {
    throw new BackupProblem("failed", "The time zone is not known");
  }
  return { schedule, hour, zone, keep };
}

/** The bucket from the form, once it answered. */
async function readBucket(
  input: Record<string, unknown>,
  saved: ScheduleSettings["s3"],
): Promise<ScheduleSettings["s3"]> {
  const destination = parseDestination(input);
  let secret = String(input.secretAccessKey ?? "").trim();
  if (!secret) {
    // The saved one only goes where it was saved for.
    if (
      saved?.endpoint !== destination.endpoint ||
      saved.accessKeyId !== destination.accessKeyId
    ) {
      throw new BackupProblem("failed", "Enter the secret access key");
    }
    secret = await decryptSystemSecret(saved.secretSealed);
  }
  const client = await openDestination(destination, secret);
  await client.list(destination.prefix, 1);
  return { ...destination, secretSealed: await encryptSystemSecret(secret) };
}

/**
 * Saves what the form sent. Secrets left out stay as they are. A bucket is
 * only saved once it answered.
 */
export async function saveSchedule(
  body: Record<string, unknown>,
  userId: string,
): Promise<ScheduleSettings> {
  const before = await readSchedule();
  const timing = readTiming(body, before);

  let passphraseSealed = before?.passphraseSealed ?? null;
  if (body.passphrase) {
    assertPassphrase(body.passphrase);
    passphraseSealed = await encryptSystemSecret(body.passphrase);
  }
  if (timing.schedule !== "off" && !passphraseSealed) {
    throw new BackupProblem("passphrase", "Set a passphrase for the backups");
  }

  let s3 = before?.s3 ?? null;
  if (body.s3 !== undefined) {
    s3 = body.s3
      ? await readBucket(body.s3 as Record<string, unknown>, s3)
      : null;
  }

  const settings: ScheduleSettings = {
    ...timing,
    recordings: body.recordings === true,
    outsideKeys: body.outsideKeys === true,
    passphraseSealed,
    s3,
    savedBy: userId,
  };
  await createCurrentSettingsRepository().set(
    SCHEDULE_KEY,
    JSON.stringify(settings),
  );
  await applySchedule();
  return settings;
}

/** Whose bottom bar shows a scheduled run. */
async function ownerFor(settings: ScheduleSettings): Promise<string> {
  const admins = await resolveAudience("admins");
  return settings.savedBy && admins.includes(settings.savedBy)
    ? settings.savedBy
    : (admins[0] ?? settings.savedBy ?? "");
}

type RunContext = Pick<NewBackup, "ipAddress" | "userAgent"> & {
  userId: string;
};

/** A backup with the saved passphrase and bucket. */
export async function runSavedBackup(
  trigger: "now" | "schedule",
  by?: RunContext,
) {
  const settings = await readSchedule();
  let passphrase = "";
  try {
    passphrase = await decryptSystemSecret(settings?.passphraseSealed ?? "");
  } catch {
    // Sealed with a key this server no longer has.
  }
  if (!settings || !passphrase) {
    throw new BackupProblem("passphrase", "Set a passphrase for the backups");
  }
  const { s3 } = settings;
  return startBackup({
    ownerId: by?.userId ?? (await ownerFor(settings)),
    ipAddress: by?.ipAddress,
    userAgent: by?.userAgent,
    passphrase,
    recordings: settings.recordings,
    outsideKeys: settings.outsideKeys,
    trigger,
    keep: settings.keep,
    ...(s3 && {
      copy: async (name, file, signal, onProgress) =>
        copyToBucket({
          client: await openDestination(
            s3,
            await decryptSystemSecret(s3.secretSealed),
          ),
          prefix: s3.prefix,
          name,
          file,
          id: instanceId(),
          keep: settings.keep,
          signal,
          onProgress,
        }),
    }),
  });
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });

export async function scheduledBackup(
  { dueAt, signal }: ScheduledRun,
  wait = 60_000,
): Promise<void> {
  if (Date.now() - dueAt.getTime() > MISSED_MS) await alertMissed(dueAt);
  while (isBackingUp() && !signal.aborted) await pause(wait, signal);
  if (signal.aborted) return;
  const settings = await readSchedule();
  if (!settings || settings.schedule === "off") return;
  try {
    const { finished } = await runSavedBackup("schedule");
    await finished;
  } catch (error) {
    databaseLogger.error("The scheduled backup did not run", error, {
      operation: "server_backup_schedule",
    });
    await recordRun({
      at: new Date().toISOString(),
      trigger: "schedule",
      name: null,
      size: null,
      ok: false,
      problem: error instanceof BackupProblem ? error.code : "failed",
      copy: null,
    });
  }
}

let schedule: SavedSchedule | null = null;

/** Puts the saved row in line with the settings. */
async function applySchedule(): Promise<void> {
  if (!schedule) return;
  const settings = await readSchedule();
  const timing = settings && backupTiming(settings);
  if (timing) await schedule.set(ITEM, timing);
  else await schedule.remove(ITEM);
}

export async function nextBackupAt(): Promise<string | null> {
  return (await schedule?.get(ITEM))?.nextRunAt ?? null;
}

export async function startServerBackupSchedule(): Promise<void> {
  try {
    const interrupted = await takeInterrupted();
    if (interrupted) await recordRun(interrupted);
    schedule ??= savedSchedules.register(KIND, {
      run: (due) => scheduledBackup(due),
      missed: "run",
    }).schedule;
    await applySchedule();
  } catch (error) {
    databaseLogger.error("Could not start the backup schedule", error, {
      operation: "server_backup_schedule",
    });
  }
}

/** The rows of a restored server say when the old one had its next run. */
export async function forgetNextBackup(): Promise<void> {
  await createCurrentSavedScheduleRepository().delete(KIND, ITEM);
}
