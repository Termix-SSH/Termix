/**
 * Which addresses may use this server: everyone's, or only admin accounts'.
 * Off when the list is empty. ALLOWED_ADDRESSES_OFF=true turns it off for
 * someone who locked themselves out, and the desktop app's own backend has no
 * use for it.
 */

import type { IncomingMessage } from "node:http";
import type { NextFunction, Request, Response } from "express";
import {
  createCurrentSettingsRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { authLogger } from "../logging/logger.js";
import { addressInList, readAddressList } from "./address-list.js";
import { isEmbeddedBackend } from "./embedded-host.js";
import { hit } from "./rate-limit.js";
import { getClientIp } from "./request-origin.js";

export const ALLOWED_ADDRESSES_KEY = "allowed_addresses";

export type AddressScope = "all" | "admins";

export interface AllowedAddresses {
  scope: AddressScope;
  addresses: string[];
}

const NO_LIMIT: AllowedAddresses = { scope: "all", addresses: [] };
const REFUSAL_AUDIT = { max: 1, windowMs: 10 * 60 * 1000 };
/** All addresses together, so many of them can't fill the log either. */
const REFUSAL_AUDIT_TOTAL = { max: 60, windowMs: 10 * 60 * 1000 };

// Health probes and certificate checks come from anywhere.
const EXEMPT = [
  /^\/health(\/(live|ready))?$/,
  /^\/\.well-known\/acme-challenge\/[^/]+$/,
];

let current: AllowedAddresses = NO_LIMIT;

export function getAllowedAddresses(): AllowedAddresses {
  return current;
}

function parseStored(raw: string | null): AllowedAddresses {
  if (!raw) return NO_LIMIT;
  const stored = JSON.parse(raw) as Partial<AllowedAddresses>;
  const list = readAddressList(stored.addresses);
  if (!list || list.invalid !== undefined || list.tooMany) {
    throw new Error(
      "The saved list of allowed addresses can't be read. Start with ALLOWED_ADDRESSES_OFF=true and save it again.",
    );
  }
  return {
    scope: stored.scope === "admins" ? "admins" : "all",
    addresses: list.addresses,
  };
}

/** Read before the server takes requests, so there is no open moment. */
export async function loadAllowedAddresses(): Promise<void> {
  const raw = await createCurrentSettingsRepository().get(
    ALLOWED_ADDRESSES_KEY,
  );
  try {
    current = parseStored(raw);
  } catch (error) {
    // Starting without the limit would open the server to everyone.
    if (!isTurnedOff()) throw error;
    current = NO_LIMIT;
  }
  if (current.addresses.length > 0 && isTurnedOff()) {
    authLogger.warn("Allowed addresses are not checked", {
      operation: "allowed_addresses_off",
      reason: isEmbeddedBackend() ? "desktop app" : "ALLOWED_ADDRESSES_OFF",
    });
  }
}

export async function saveAllowedAddresses(
  next: AllowedAddresses,
): Promise<void> {
  await createCurrentSettingsRepository().set(
    ALLOWED_ADDRESSES_KEY,
    JSON.stringify(next),
  );
  current = next;
}

export function isTurnedOff(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.ALLOWED_ADDRESSES_OFF?.trim().toLowerCase() === "true" ||
    isEmbeddedBackend(env)
  );
}

/** Whether this address may use the server at all, whoever is behind it. */
export function isAddressAllowed(address: string): boolean {
  return (
    current.scope !== "all" ||
    current.addresses.length === 0 ||
    isTurnedOff() ||
    addressInList(address, current.addresses)
  );
}

/** Whether an admin account may be used from this address. */
export function isAdminAddressAllowed(address: string): boolean {
  return (
    current.addresses.length === 0 ||
    isTurnedOff() ||
    addressInList(address, current.addresses)
  );
}

/** True when this user is an admin and may not be used from here. */
export async function adminAddressRefused(
  req: Request | IncomingMessage,
  userId: string,
): Promise<boolean> {
  const address = getClientIp(req);
  if (isAdminAddressAllowed(address)) return false;
  const user = await createCurrentUserRepository().findById(userId);
  if (!user?.isAdmin) return false;
  auditRefusal(address, { userId, username: user.username });
  return true;
}

/** Answers and returns true when an admin account is used from elsewhere. */
export async function refuseAdminAddress(
  req: Request,
  res: Response,
  userId: string,
): Promise<boolean> {
  if (!(await adminAddressRefused(req, userId))) return false;
  res.status(403).json(ADDRESS_REFUSAL);
  return true;
}

export const ADDRESS_REFUSAL = {
  error: "Your address is not allowed to use this server",
  code: "ADDRESS_NOT_ALLOWED",
};

/** One line per address every ten minutes, and never a flood of them. */
export function auditRefusal(
  address: string,
  who: { userId: string | null; username: string } = {
    userId: null,
    username: "unknown",
  },
): void {
  if (hit(`address-refused:${who.userId}:${address}`, REFUSAL_AUDIT)) return;
  if (hit("address-refused", REFUSAL_AUDIT_TOTAL)) return;
  void import("../audit/audit-logger.js")
    .then(({ logAudit }) =>
      logAudit({
        ...who,
        action: "address_refused",
        resourceType: "session",
        ipAddress: address,
        success: false,
        errorMessage: "Address not on the allowed list",
      }),
    )
    .catch(() => {});
}

export function allowedAddressesGuard(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const address = getClientIp(req);
  if (
    isAddressAllowed(address) ||
    EXEMPT.some((pattern) => pattern.test(req.path))
  ) {
    return next();
  }
  auditRefusal(address);
  res.status(403).json(ADDRESS_REFUSAL);
}

/** Test seam. */
export function setAllowedAddressesForTests(
  next: AllowedAddresses = NO_LIMIT,
): void {
  current = next;
}
