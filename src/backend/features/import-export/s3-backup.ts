import type { Request, Response, Router } from "express";
import { S3Error } from "../../network/s3/client.js";
import {
  cleanPrefix,
  DestinationProblem,
  openDestination,
  parseDestination,
  s3Message,
  type S3Destination,
} from "../../network/s3/destination.js";
import {
  checkTiming,
  daily,
  weekly,
  type Timing,
} from "../../schedule/timing.js";
import type { FeatureContext } from "../types.js";
import { openBackup, sealBackup } from "./backup-crypto.js";
import { keepReachable, readOldLogin } from "./from-object-storage.js";
import { getErrorMessage } from "../../utils/error-message.js";

type BackupSchedule = "off" | "daily" | "weekly";

interface SavedBucket extends S3Destination {
  secretSealed: string;
  tokenSealed?: string;
  /**
   * Copied from an Object Storage login someone else may have made, so the
   * keys only go to the bucket and folder they were used with.
   */
  borrowed?: boolean;
}

interface BackupConfig {
  s3: SavedBucket | null;
  schedule: BackupSchedule;
  /** Hour of the day in `zone`, for scheduled backups. */
  hour: number;
  zone: string;
  keep: number;
  passphraseSealed: string;
  lastRunAt: string | null;
  lastStatus: "success" | "failed" | null;
  lastError: string | null;
}

/** Saved before core talked to buckets itself, always with a UTC hour. */
type OldConfig = Omit<BackupConfig, "s3" | "zone"> & {
  accountId: number;
  bucket: string;
  prefix: string;
};

type BackupConfigView = Omit<BackupConfig, "passphraseSealed" | "s3"> & {
  s3: S3Destination | null;
  hasPassphrase: boolean;
  nextRunAt: string | null;
};

const KEY_PREFIX = "backup:";
const FILE = /^termix-hosts-\d{8}-\d{6}\.json$/;
/** The most text one backup is read back with. */
const MAX_BYTES = 64 * 1024 * 1024;
const ENTER_AGAIN =
  "Enter the bucket and keys again. Termix now connects to the bucket itself.";

class BackupError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** A message for the user, never the provider's own text. */
const messageOf = (error: unknown) =>
  error instanceof S3Error ? s3Message(error) : getErrorMessage(error);

/** When a backup runs, or null when it is off. */
export function backupTiming(
  schedule: BackupSchedule,
  hour: number,
  zone: string,
): Timing | null {
  if (schedule === "off") return null;
  const at = { hour, zone };
  // Sundays, so a weekly backup lands on a quiet day.
  return schedule === "weekly" ? weekly([0], at) : daily(at);
}

function backupFileName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `termix-hosts-${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}.json`
  );
}

/** When to back up, how much to keep and the passphrase, checked. */
function choicesFrom(raw: Record<string, unknown>, old: BackupConfig | null) {
  const schedule: BackupSchedule =
    raw.schedule === "daily" || raw.schedule === "weekly"
      ? raw.schedule
      : "off";
  const hour = Number(raw.hour ?? 3);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new BackupError("The hour must be from 0 to 23");
  }
  const zone = String(raw.zone ?? old?.zone ?? "UTC").slice(0, 64);
  try {
    checkTiming(daily({ hour, zone }));
  } catch {
    throw new BackupError("The time zone is not known");
  }
  const keep = Number(raw.keep ?? 14);
  if (!Number.isInteger(keep) || keep < 1 || keep > 365) {
    throw new BackupError("Keep from 1 to 365 backups");
  }
  const passphrase = typeof raw.passphrase === "string" ? raw.passphrase : "";
  if (passphrase && passphrase.length < 8) {
    throw new BackupError("The passphrase needs at least 8 characters");
  }
  if (!passphrase && !old?.passphraseSealed) {
    throw new BackupError("Set a passphrase to lock the backups");
  }
  return { schedule, hour, zone, keep, passphrase };
}

/** A backup's hosts and saved logins, or why it can't be opened. */
function openedBackup(
  text: string,
  passphrase: string,
): { hosts?: unknown; credentials?: unknown } {
  try {
    return JSON.parse(openBackup(text, passphrase));
  } catch (error) {
    throw new BackupError(
      error instanceof SyntaxError
        ? "This backup is damaged"
        : getErrorMessage(error),
    );
  }
}

/** The backups among a listing, newest first. */
export function backupFiles(
  objects: Array<{ key: string; size: number; modifiedAt: string | null }>,
  prefix: string,
) {
  return objects
    .filter(
      (o) => o.key.startsWith(prefix) && FILE.test(o.key.slice(prefix.length)),
    )
    .sort((a, b) => b.key.localeCompare(a.key));
}

export function createBackups(ctx: FeatureContext) {
  const keyOf = (userId: string) => `${KEY_PREFIX}${userId}`;

  async function read(userId: string): Promise<BackupConfig | null> {
    const value = await ctx.kv.get(keyOf(userId));
    return value && typeof value === "object" ? (value as BackupConfig) : null;
  }

  async function write(userId: string, config: BackupConfig) {
    await ctx.kv.set(keyOf(userId), config);
  }

  /** The setup can be changed or removed while a backup runs, so read it again. */
  async function saveResult(
    userId: string,
    result: Pick<BackupConfig, "lastStatus" | "lastError">,
  ) {
    const current = await read(userId);
    if (!current) return;
    await write(userId, {
      ...current,
      ...result,
      lastRunAt: new Date().toISOString(),
    });
  }

  async function view(userId: string): Promise<BackupConfigView | null> {
    const config = await read(userId);
    if (!config) return null;
    const { passphraseSealed, s3, ...rest } = config;
    const destination = s3 && {
      endpoint: s3.endpoint,
      region: s3.region,
      bucket: s3.bucket,
      prefix: s3.prefix,
      pathStyle: s3.pathStyle,
      accessKeyId: s3.accessKeyId,
      ca: s3.ca,
    };
    return {
      ...rest,
      s3: destination,
      hasPassphrase: !!passphraseSealed,
      nextRunAt: (await schedule.get(userId))?.nextRunAt ?? null,
    };
  }

  async function secretsOf(bucket: SavedBucket) {
    const secret = await ctx.secrets.unseal(bucket.secretSealed);
    if (!secret) throw new BackupError(ENTER_AGAIN, 409);
    const token = bucket.tokenSealed
      ? await ctx.secrets.unseal(bucket.tokenSealed)
      : null;
    return { secret, token: token ?? undefined };
  }

  async function open(bucket: SavedBucket) {
    const { secret, token } = await secretsOf(bucket);
    return openDestination(bucket, secret, token);
  }

  /** The bucket in the form, checked to answer. Saved keys stay when left out. */
  async function bucketFrom(
    input: Record<string, unknown>,
    old: SavedBucket | null,
  ): Promise<SavedBucket> {
    const destination = parseDestination(input);
    const secret = String(input.secretAccessKey ?? "").trim();
    let saved: SavedBucket;
    if (secret) {
      saved = {
        ...destination,
        secretSealed: await ctx.secrets.seal(secret),
      };
    } else {
      const same =
        old &&
        old.endpoint === destination.endpoint &&
        old.accessKeyId === destination.accessKeyId &&
        (!old.borrowed ||
          (old.bucket === destination.bucket &&
            old.prefix === destination.prefix));
      if (!same) throw new BackupError("Enter the secret access key");
      saved = {
        ...destination,
        secretSealed: old.secretSealed,
        ...(old.tokenSealed && { tokenSealed: old.tokenSealed }),
        ...(old.borrowed && { borrowed: true }),
      };
    }
    await (await open(saved)).list(saved.prefix, 1);
    return saved;
  }

  async function save(userId: string, raw: Record<string, unknown>) {
    const old = await read(userId);
    const { passphrase, ...choices } = choicesFrom(raw, old);
    if (!raw.s3 && !old?.s3) throw new BackupError("Enter a bucket");
    const config: BackupConfig = {
      s3: raw.s3
        ? await bucketFrom(raw.s3 as Record<string, unknown>, old?.s3 ?? null)
        : old!.s3,
      ...choices,
      passphraseSealed: passphrase
        ? await ctx.secrets.seal(passphrase)
        : old!.passphraseSealed,
      lastRunAt: old?.lastRunAt ?? null,
      lastStatus: old?.lastStatus ?? null,
      lastError: old?.lastError ?? null,
    };
    await write(userId, config);
    await setSchedule(userId, config);
    return view(userId);
  }

  /** Exports the user's hosts with their secrets, locks and uploads it. */
  async function run(userId: string): Promise<{ key: string; hosts: number }> {
    const config = await read(userId);
    if (!config) throw new BackupError("Set up the backup first", 404);
    const job = (await import("../../jobs/jobs.js")).jobs.start({
      ownerId: userId,
      featureId: "import-export",
      kind: "host-backup",
      title: { key: "jobs.title.backup" },
    });
    try {
      if (!config.s3) throw new BackupError(ENTER_AGAIN, 409);
      const passphrase = await ctx.secrets.unseal(config.passphraseSealed);
      if (!passphrase)
        throw new Error("The saved passphrase could not be read");
      const client = await open(config.s3);
      const { prefix } = config.s3;
      const exported = await ctx.hosts.exportMany();
      const key = `${prefix}${backupFileName()}`;
      const body = sealBackup(
        JSON.stringify({ ...exported, exportedAt: new Date().toISOString() }),
        passphrase,
      );
      await client.put(key, Buffer.from(body));
      // Read back and opened, so a backup that can't be used is noticed now.
      const stored = JSON.parse(
        openBackup(await client.getText(key, MAX_BYTES), passphrase),
      ) as { hosts?: unknown[] };
      if (stored.hosts?.length !== exported.hosts.length) {
        throw new Error("The backup in the bucket does not hold every host");
      }
      const all = backupFiles(
        await client.list(`${prefix}termix-hosts-`),
        prefix,
      );
      for (const old of all.slice(config.keep)) {
        await client.remove(old.key).catch(() => {});
      }
      await saveResult(userId, { lastStatus: "success", lastError: null });
      job.done();
      return { key, hosts: exported.hosts.length };
    } catch (error) {
      job.fail();
      await saveResult(userId, {
        lastStatus: "failed",
        lastError: messageOf(error).slice(0, 500),
      });
      throw error;
    }
  }

  async function bucketOf(userId: string): Promise<SavedBucket> {
    const config = await read(userId);
    if (!config) throw new BackupError("Set up the backup first", 404);
    if (!config.s3) throw new BackupError(ENTER_AGAIN, 409);
    return config.s3;
  }

  async function list(userId: string) {
    if (!(await read(userId))?.s3) return [];
    const bucket = await bucketOf(userId);
    const client = await open(bucket);
    return backupFiles(
      await client.list(`${bucket.prefix}termix-hosts-`),
      bucket.prefix,
    );
  }

  async function restore(
    userId: string,
    key: string,
    passphrase: string,
    overwrite: boolean,
  ) {
    const bucket = await bucketOf(userId);
    if (
      !key.startsWith(bucket.prefix) ||
      !FILE.test(key.slice(bucket.prefix.length))
    ) {
      throw new BackupError("Pick one of the backups");
    }
    const config = (await read(userId))!;
    const client = await open(bucket);
    const secret =
      passphrase || (await ctx.secrets.unseal(config.passphraseSealed)) || "";
    const text = await client.getText(key, MAX_BYTES);
    const parsed = openedBackup(text, secret);
    const hosts = Array.isArray(parsed.hosts)
      ? (parsed.hosts as Record<string, unknown>[])
      : [];
    const credentials = Array.isArray(parsed.credentials)
      ? (parsed.credentials as Record<string, unknown>[])
      : undefined;
    if (!hosts.length) return { success: 0, updated: 0, skipped: 0, failed: 0 };
    const { success, updated, skipped, failed } = await ctx.hosts.importAll(
      hosts,
      { overwrite, credentials },
    );
    return { success, updated, skipped, failed };
  }

  const schedule = ctx.schedule.saved("backup", {
    missed: "run",
    run: ({ item: userId }) => runScheduled(userId),
  });

  async function setSchedule(userId: string, config: BackupConfig) {
    const timing = backupTiming(config.schedule, config.hour, config.zone);
    if (timing) await schedule.set(userId, timing);
    else await schedule.remove(userId);
  }

  /** Moves a setup over from an Object Storage login. */
  async function convert(
    userId: string,
    old: OldConfig,
  ): Promise<BackupConfig> {
    const { accountId, bucket, prefix, ...rest } = old;
    const login = await readOldLogin(accountId, userId);
    let s3: SavedBucket | null = null;
    if (login) {
      s3 = {
        endpoint: login.endpoint.replace(/(?<!\/)\/+$/, ""),
        region: login.region,
        bucket,
        prefix: cleanPrefix(prefix),
        pathStyle: login.pathStyle,
        accessKeyId: login.accessKeyId,
        ca: login.ca,
        secretSealed: await ctx.secrets.seal(login.secretAccessKey),
        ...(login.sessionToken && {
          tokenSealed: await ctx.secrets.seal(login.sessionToken),
        }),
        borrowed: true,
      };
      const added = await keepReachable(s3.endpoint);
      if (added) {
        ctx.log.info(
          `Allowed ${added} for backups, since a saved backup used it`,
        );
      }
    }
    return {
      ...rest,
      s3,
      // The same moment every day as before.
      zone: "UTC",
      ...(!s3 && { lastStatus: "failed" as const, lastError: ENTER_AGAIN }),
    };
  }

  /**
   * Setups saved before the schedule had its own table get their row, and
   * ones that used an Object Storage login get the login itself.
   */
  async function restoreSchedules() {
    for (const name of await ctx.kv.list()) {
      if (!name.startsWith(KEY_PREFIX)) continue;
      const userId = name.slice(KEY_PREFIX.length);
      let config = await read(userId);
      if (!config) continue;
      try {
        if ("accountId" in config) {
          config = await convert(userId, config as unknown as OldConfig);
          await write(userId, config);
        }
        await setSchedule(userId, config);
      } catch (error) {
        ctx.log.warn(`A backup setup could not be loaded: ${messageOf(error)}`);
      }
    }
  }

  async function runScheduled(userId: string) {
    if (!(await read(userId))) return schedule.remove(userId);
    try {
      await ctx.asUser(userId, () => run(userId));
    } catch (error) {
      await ctx.notify
        .send({
          title: "Hosts backup to S3 failed",
          body: messageOf(error),
          severity: "warning",
          category: "import-export.backup_failed",
          audience: { userId },
          dedupeKey: `import-export:backup:${userId}`,
        })
        .catch(() => {});
    }
  }

  async function remove(userId: string) {
    await schedule.remove(userId);
    await ctx.kv.delete(keyOf(userId));
  }

  return {
    view,
    save,
    run,
    list,
    restore,
    restoreSchedules,
    remove,
  };
}

type Backups = ReturnType<typeof createBackups>;

/** The routes for the bucket backup, under /backup. */
export function registerBackupRoutes(
  router: Router,
  ctx: FeatureContext,
  backups: Backups,
): void {
  const actor = () => ctx.currentActor()!;
  const handle =
    (fn: (req: Request) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try {
        res.json(await fn(req));
      } catch (error) {
        if (error instanceof BackupError) {
          return res.status(error.status).json({ error: error.message });
        }
        if (error instanceof DestinationProblem) {
          return res.status(400).json({ error: error.message });
        }
        if (error instanceof S3Error) {
          ctx.log.warn(`The backup bucket refused: ${error.code}`);
          return res.status(400).json({ error: s3Message(error) });
        }
        ctx.log.warn(`Hosts backup failed: ${getErrorMessage(error)}`);
        res
          .status(502)
          .json({ error: "The backup could not reach the bucket" });
      }
    };

  /**
   * @openapi
   * /plugin-api/import-export/backup:
   *   get:
   *     summary: Your hosts backup to an S3 bucket
   *     description: The backup setup of the signed in user, without the passphrase and secret key.
   *     tags:
   *       - Import and Export
   *     responses:
   *       200:
   *         description: The setup.
   */
  router.get(
    "/backup",
    handle(async () => ({ config: await backups.view(actor()) })),
  );

  /**
   * @openapi
   * /plugin-api/import-export/backup:
   *   put:
   *     summary: Save the hosts backup setup
   *     description: Where backups go, how often and how many to keep. A new passphrase or secret key replaces the saved one; leave it empty to keep it. The bucket has to answer before it is saved.
   *     tags:
   *       - Import and Export
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               s3:
   *                 type: object
   *                 description: An S3 compatible bucket. Private addresses have to be allowed by an admin.
   *                 properties:
   *                   endpoint: { type: string }
   *                   region: { type: string }
   *                   bucket: { type: string }
   *                   prefix: { type: string }
   *                   pathStyle: { type: boolean }
   *                   accessKeyId: { type: string }
   *                   secretAccessKey: { type: string }
   *                   ca: { type: string }
   *               schedule:
   *                 type: string
   *                 enum: [off, daily, weekly]
   *               hour:
   *                 type: integer
   *                 description: Hour of the day in the time zone, 0 to 23.
   *               zone:
   *                 type: string
   *                 description: IANA time zone, like America/Chicago.
   *               keep:
   *                 type: integer
   *               passphrase:
   *                 type: string
   *     responses:
   *       200:
   *         description: The saved setup.
   */
  router.put(
    "/backup",
    handle(async (req) => ({
      config: await backups.save(
        actor(),
        (req.body ?? {}) as Record<string, unknown>,
      ),
    })),
  );

  /**
   * @openapi
   * /plugin-api/import-export/backup:
   *   delete:
   *     summary: Stop backing up to the bucket
   *     description: Removes the setup. Backups already in the bucket stay.
   *     tags:
   *       - Import and Export
   *     responses:
   *       200:
   *         description: Removed.
   */
  router.delete(
    "/backup",
    handle(async () => {
      await backups.remove(actor());
      return { ok: true };
    }),
  );

  /**
   * @openapi
   * /plugin-api/import-export/backup/run:
   *   post:
   *     summary: Back up your hosts now
   *     tags:
   *       - Import and Export
   *     responses:
   *       200:
   *         description: The new backup file and how many hosts it holds.
   */
  router.post(
    "/backup/run",
    handle(async () => backups.run(actor())),
  );

  /**
   * @openapi
   * /plugin-api/import-export/backup/files:
   *   get:
   *     summary: Your backups in the bucket
   *     tags:
   *       - Import and Export
   *     responses:
   *       200:
   *         description: The backup files, newest first.
   */
  router.get(
    "/backup/files",
    handle(async () => ({ files: await backups.list(actor()) })),
  );

  /**
   * @openapi
   * /plugin-api/import-export/backup/restore:
   *   post:
   *     summary: Restore hosts from a backup
   *     description: Opens one of your backups and imports its hosts. Leave the passphrase empty to use the saved one.
   *     tags:
   *       - Import and Export
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [key]
   *             properties:
   *               key:
   *                 type: string
   *               passphrase:
   *                 type: string
   *               overwrite:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: How many hosts were added, updated, skipped or failed.
   */
  router.post(
    "/backup/restore",
    handle(async (req) =>
      backups.restore(
        actor(),
        String(req.body?.key ?? ""),
        typeof req.body?.passphrase === "string" ? req.body.passphrase : "",
        req.body?.overwrite === true,
      ),
    ),
  );
}
