/** What the backup card holds, and what it sends to the server. */

import { timeZone } from "@/lib/format";
import { pathStyleFor } from "@/lib/backup-fields";
import type {
  BackupSchedule,
  NewBackupSchedule,
} from "@/api/server-backup-api";

export const MIN_PASSPHRASE = 12;

export interface BackupForm {
  schedule: BackupSchedule["schedule"];
  hour: number;
  zone: string;
  keep: string;
  recordings: boolean;
  outsideKeys: boolean;
  passphrase: string;
  again: string;
  s3On: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  /** null follows the endpoint: off for Amazon, on for the rest */
  pathStyle: boolean | null;
  accessKeyId: string;
  secret: string;
  ca: string;
}

export function formOf(saved: BackupSchedule): BackupForm {
  return {
    schedule: saved.schedule,
    hour: saved.hour,
    zone: saved.zone ?? timeZone(),
    keep: String(saved.keep),
    recordings: saved.recordings,
    outsideKeys: saved.outsideKeys,
    passphrase: "",
    again: "",
    s3On: !!saved.s3,
    endpoint: saved.s3?.endpoint ?? "",
    region: saved.s3?.region ?? "",
    bucket: saved.s3?.bucket ?? "",
    prefix: saved.s3?.prefix ?? "",
    pathStyle: saved.s3?.pathStyle ?? null,
    accessKeyId: saved.s3?.accessKeyId ?? "",
    secret: "",
    ca: saved.s3?.ca ?? "",
  };
}

export const changed = (form: BackupForm, saved: BackupSchedule) =>
  JSON.stringify(form) !== JSON.stringify(formOf(saved));

export const pathStyleOf = (form: BackupForm) =>
  pathStyleFor(form.endpoint, form.pathStyle);

/** The saved secret key is only good for the place it was saved for. */
export const keepsSecret = (form: BackupForm, saved: BackupSchedule) =>
  !!saved.s3 &&
  saved.s3.endpoint === form.endpoint.trim() &&
  saved.s3.accessKeyId === form.accessKeyId.trim();

const BUCKET_FIELDS = [
  "endpoint",
  "region",
  "bucket",
  "prefix",
  "pathStyle",
  "accessKeyId",
  "secret",
  "ca",
  "s3On",
] as const;

export function toSchedule(
  form: BackupForm,
  saved: BackupSchedule,
): NewBackupSchedule {
  const before = formOf(saved);
  const bucketChanged = BUCKET_FIELDS.some((key) => form[key] !== before[key]);
  return {
    schedule: form.schedule,
    hour: form.hour,
    zone: form.zone,
    keep: Number(form.keep),
    recordings: form.recordings,
    outsideKeys: form.outsideKeys,
    ...(form.passphrase && { passphrase: form.passphrase }),
    // Left out keeps the saved bucket, so other changes save while it is down.
    ...(bucketChanged && {
      s3: form.s3On
        ? {
            endpoint: form.endpoint.trim(),
            region: form.region.trim(),
            bucket: form.bucket.trim(),
            prefix: form.prefix.trim(),
            pathStyle: pathStyleOf(form),
            accessKeyId: form.accessKeyId.trim(),
            ca: form.ca.trim(),
            ...(form.secret && { secretAccessKey: form.secret }),
          }
        : null,
    }),
  };
}

export type FormFault =
  | "passphraseShort"
  | "passphraseMismatch"
  | "passphraseNeeded"
  | "keep"
  | "bucket"
  | "accessKey"
  | "secret";

export function faults(
  form: BackupForm,
  saved: BackupSchedule,
  needsPassphrase: boolean,
): FormFault[] {
  const list: FormFault[] = [];
  if (form.passphrase) {
    if (form.passphrase.length < MIN_PASSPHRASE) list.push("passphraseShort");
    else if (form.again !== form.passphrase) list.push("passphraseMismatch");
  } else if (needsPassphrase && !saved.hasPassphrase) {
    list.push("passphraseNeeded");
  }
  const keep = Number(form.keep);
  if (!Number.isInteger(keep) || keep < 1 || keep > 365) list.push("keep");
  if (form.s3On) {
    if (!form.bucket.trim()) list.push("bucket");
    if (!form.accessKeyId.trim()) list.push("accessKey");
    if (!form.secret && !keepsSecret(form, saved)) list.push("secret");
  }
  return list;
}
