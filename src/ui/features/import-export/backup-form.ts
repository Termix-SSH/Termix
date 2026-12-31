import { formatDateTime, timeZone } from "@/lib/format";

type Schedule = "off" | "daily" | "weekly";

interface Bucket {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  accessKeyId: string;
  ca: string | null;
}

export interface Config {
  s3: Bucket | null;
  schedule: Schedule;
  hour: number;
  zone: string;
  keep: number;
  hasPassphrase: boolean;
  lastRunAt: string | null;
  lastStatus: "success" | "failed" | null;
  lastError: string | null;
  nextRunAt: string | null;
}

export interface BackupFile {
  key: string;
  size: number;
  modifiedAt: string | null;
}

export const when = (iso: string | null) => (iso ? formatDateTime(iso) : "");

function bucketFields(s3: Bucket | null) {
  const saved: Partial<Bucket> = s3 ?? {};
  return {
    endpoint: saved.endpoint ?? "",
    region: saved.region ?? "",
    bucket: saved.bucket ?? "",
    prefix: saved.prefix ?? "termix/",
    pathStyle: saved.pathStyle ?? (null as boolean | null),
    accessKeyId: saved.accessKeyId ?? "",
    secretAccessKey: "",
    ca: saved.ca ?? "",
  };
}

/** What the fields hold; secrets are only sent when typed. */
export function formOf(config: Config | null) {
  return {
    ...bucketFields(config?.s3 ?? null),
    schedule: config?.schedule ?? ("daily" as Schedule),
    hour: config?.hour ?? 3,
    // A new setup runs on the clock of whoever makes it.
    zone: config?.zone ?? timeZone(),
    keep: config?.keep ?? 14,
    passphrase: "",
  };
}

export type Form = ReturnType<typeof formOf>;
export type SetField = <K extends keyof Form>(key: K, value: Form[K]) => void;
