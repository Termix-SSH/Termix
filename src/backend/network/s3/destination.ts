/** Where backups go in a bucket: what a person types, and opening it. */
import { createCurrentSettingsRepository } from "../../database/repositories/factory.js";
import { parseNotificationAllowlist } from "../notification-egress.js";
import { S3Client, S3Error, type S3Problem } from "./client.js";

/** Private addresses an admin lets backups reach. */
export const PRIVATE_HOSTS_KEY = "backup_private_endpoint_allowlist";

export interface S3Destination {
  endpoint: string;
  region: string;
  bucket: string;
  /** Empty, or ends with a slash */
  prefix: string;
  pathStyle: boolean;
  accessKeyId: string;
  ca: string | null;
}

export class DestinationProblem extends Error {
  constructor(
    readonly code: "endpoint" | "bucket" | "region" | "accessKey" | "ca",
    message: string,
  ) {
    super(message);
    this.name = "DestinationProblem";
  }
}

export function cleanPrefix(value: unknown): string {
  const parts = String(value ?? "")
    .slice(0, 200)
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..");
  return parts.length ? `${parts.join("/")}/` : "";
}

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/** Throws a DestinationProblem with a message for the person who typed it. */
export function parseDestination(input: unknown): S3Destination {
  const body = (input ?? {}) as Record<string, unknown>;
  const region = text(body.region, 64) || "us-east-1";
  if (!/^[A-Za-z0-9_-]+$/.test(region)) {
    throw new DestinationProblem("region", "That is not a region name");
  }
  let endpoint =
    text(body.endpoint, 500) || `https://s3.${region}.amazonaws.com`;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(endpoint))
    endpoint = `https://${endpoint}`;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new DestinationProblem("endpoint", "That is not an address");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new DestinationProblem(
      "endpoint",
      "The endpoint is an http or https address",
    );
  }
  const bucket = text(body.bucket, 255);
  if (!/^[A-Za-z0-9._-]+$/.test(bucket) || /^\.+$/.test(bucket)) {
    throw new DestinationProblem("bucket", "Enter a bucket name");
  }
  const accessKeyId = text(body.accessKeyId, 256);
  if (!accessKeyId || /\s/.test(accessKeyId)) {
    throw new DestinationProblem("accessKey", "Enter the access key");
  }
  const ca = typeof body.ca === "string" ? body.ca.trim() : "";
  if (
    ca &&
    (ca.length > 65_536 || !ca.includes("-----BEGIN CERTIFICATE-----"))
  ) {
    throw new DestinationProblem("ca", "The CA certificate is not in PEM form");
  }
  return {
    endpoint: `${url.origin}${url.pathname.replace(/\/+$/, "")}`,
    region,
    bucket,
    prefix: cleanPrefix(body.prefix),
    pathStyle:
      typeof body.pathStyle === "boolean"
        ? body.pathStyle
        : !url.hostname.endsWith(".amazonaws.com"),
    accessKeyId,
    ca: ca || null,
  };
}

export async function privateBackupHosts(): Promise<string[]> {
  return parseNotificationAllowlist(
    await createCurrentSettingsRepository().get(PRIVATE_HOSTS_KEY),
  );
}

export async function openDestination(
  destination: S3Destination,
  secretAccessKey: string,
  sessionToken?: string,
): Promise<S3Client> {
  return new S3Client(
    {
      endpoint: destination.endpoint,
      region: destination.region,
      pathStyle: destination.pathStyle,
      accessKeyId: destination.accessKeyId,
      secretAccessKey,
      ...(sessionToken && { sessionToken }),
      ...(destination.ca && { ca: destination.ca }),
    },
    destination.bucket,
    await privateBackupHosts(),
  );
}

export const S3_MESSAGES: Record<S3Problem, string> = {
  keys: "The access key or secret key was refused",
  noBucket: "There is no bucket with that name",
  notFound: "That file is not in the bucket",
  privateAddress:
    "The endpoint is a private address. An admin can allow it under private backup endpoints in Settings, Data",
  blockedAddress: "That endpoint address is not allowed",
  certificate:
    "The certificate of the endpoint is not trusted. Add its CA certificate",
  clock: "The storage says the clock of this server is wrong",
  unreachable: "The endpoint could not be reached",
  refused: "The storage refused the request",
};

/** A message for the screen, never the provider's own text. */
export const s3Message = (error: S3Error) => S3_MESSAGES[error.problem];
