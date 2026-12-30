import crypto from "node:crypto";
import { sealForPlugin, unsealForPlugin } from "../../plugins/plugin-seal.js";
import {
  generateTotpSecret,
  matchTotpStep,
  otpauthUrl,
} from "../../auth/totp.js";
import type { EnrollmentRepository } from "./repository.js";

const FEATURE_ID = "totp";
export const FACTOR_ID = "totp";

const BACKUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BACKUP_CODE_COUNT = 8;

/** Eight characters from a CSPRNG; Math.random is not fit for secrets. */
export function generateBackupCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += BACKUP_CODE_ALPHABET[crypto.randomInt(BACKUP_CODE_ALPHABET.length)];
  }
  return code;
}

function generateBackupCodes(): string[] {
  return Array.from({ length: BACKUP_CODE_COUNT }, () => generateBackupCode());
}

/** Six digits, or a backup code typed with spaces or dashes in any case. */
export function normalizeCode(value: unknown): string {
  return typeof value === "string"
    ? value
        .replace(/[^a-zA-Z0-9]/g, "")
        .toUpperCase()
        .slice(0, 8)
    : "";
}

export type TotpService = ReturnType<typeof createTotpService>;

/**
 * Reads and checks a user's enrolment. Secrets are sealed with the
 * installation key, so this works during login with no acting user.
 */
export function createTotpService(repository: EnrollmentRepository) {
  const seal = (value: string) => sealForPlugin(FEATURE_ID, value);
  const unseal = (value: string | null) =>
    value ? unsealForPlugin(FEATURE_ID, value) : Promise.resolve(null);

  async function readBackupCodes(sealed: string | null): Promise<string[]> {
    const raw = await unseal(sealed);
    if (!raw) return [];
    try {
      const codes = JSON.parse(raw);
      return Array.isArray(codes) ? codes : [];
    } catch {
      return [];
    }
  }

  // The last time step each user signed in with, so a code can't be used
  // twice. Kept in memory: a restart only reopens the current window.
  const lastStep = new Map<string, number>();

  // One check at a time for each user: two requests with the same backup code
  // would both read it before either had burnt it.
  const checks = new Map<string, Promise<unknown>>();
  async function inTurn<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const before = checks.get(userId) ?? Promise.resolve();
    const mine = before.then(work, work);
    checks.set(userId, mine);
    try {
      return await mine;
    } finally {
      if (checks.get(userId) === mine) checks.delete(userId);
    }
  }

  async function sealBackupCodes(codes: string[]): Promise<string> {
    return seal(JSON.stringify(codes));
  }

  async function useBackupCode(userId: string, code: string): Promise<boolean> {
    const row = await repository.find(userId);
    const codes = await readBackupCodes(row?.backupCodes ?? null);
    const index = codes.indexOf(code);
    if (index === -1) return false;
    codes.splice(index, 1);
    await repository.save(userId, {
      backupCodes: await sealBackupCodes(codes),
    });
    return true;
  }

  return {
    async isEnrolled(userId: string): Promise<boolean> {
      return !!(await repository.find(userId))?.secret;
    },

    /** The active secret, or null when not enrolled or unreadable. */
    async activeSecret(userId: string): Promise<string | null> {
      return unseal((await repository.find(userId))?.secret ?? null);
    },

    /**
     * True for a current code from the authenticator or an unused backup
     * code, which is burnt. Null when the user has no readable secret.
     */
    async checkCode(userId: string, code: string): Promise<boolean | null> {
      const row = await repository.find(userId);
      const secret = await unseal(row?.secret ?? null);
      if (!row || !secret) return null;
      if (!code) return false;
      const step = matchTotpStep(secret, code);
      if (step !== null) {
        if (step <= (lastStep.get(userId) ?? -1)) return false;
        lastStep.set(userId, step);
        return true;
      }

      return inTurn(userId, () => useBackupCode(userId, code));
    },

    /** Starts setup with a new secret, replacing any unfinished one. */
    async startSetup(userId: string, label: string) {
      const secret = generateTotpSecret();
      await repository.save(userId, {
        pendingSecret: await seal(secret),
      });
      return { secret, otpauthUrl: otpauthUrl(secret, label) };
    },

    /** The unfinished setup's secret, when a code from it verifies. */
    async pendingSecretFor(userId: string, code: string) {
      const pending = await unseal(
        (await repository.find(userId))?.pendingSecret ?? null,
      );
      if (!pending) return { status: "not-started" as const };
      const step = matchTotpStep(pending, code);
      if (step === null) return { status: "invalid" as const };
      lastStep.set(userId, step);
      return { status: "ok" as const, secret: pending };
    },

    /** Makes the verified pending secret active and issues backup codes. */
    async activate(userId: string, secret: string): Promise<string[]> {
      const codes = generateBackupCodes();
      await repository.save(userId, {
        secret: await seal(secret),
        pendingSecret: null,
        backupCodes: await sealBackupCodes(codes),
      });
      return codes;
    },

    async replaceBackupCodes(userId: string): Promise<string[]> {
      const codes = generateBackupCodes();
      await inTurn(userId, async () =>
        repository.save(userId, {
          backupCodes: await sealBackupCodes(codes),
        }),
      );
      return codes;
    },

    remove: (userId: string) => {
      lastStep.delete(userId);
      return repository.remove(userId);
    },
  };
}
