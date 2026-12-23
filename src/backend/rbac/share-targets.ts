// The users and roles a share request names.
import {
  createCurrentRoleRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";

export interface ShareTarget {
  type: "user" | "role";
  id: string | number;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function parseShareTargets(
  body: Record<string, unknown>,
): ShareTarget[] | null {
  const rawTargets = body.targets;
  if (!Array.isArray(rawTargets) || rawTargets.length === 0) return null;

  const targets: ShareTarget[] = [];
  for (const raw of rawTargets) {
    if (!raw || typeof raw !== "object") return null;
    const { type, id } = raw as { type?: unknown; id?: unknown };
    if (type === "user" && isNonEmptyString(id)) {
      targets.push({ type: "user", id });
    } else if (
      type === "role" &&
      typeof id === "number" &&
      Number.isInteger(id)
    ) {
      targets.push({ type: "role", id });
    } else {
      return null;
    }
  }

  return targets;
}

/** The first target that names no user or role, or null when all exist. */
export async function findMissingTarget(
  targets: ShareTarget[],
): Promise<ShareTarget | null> {
  const users = createCurrentUserRepository();
  const roles = createCurrentRoleRepository();
  for (const target of targets) {
    const found =
      target.type === "user"
        ? await users.findById(target.id as string)
        : await roles.findRoleById(target.id as number);
    if (!found) return target;
  }
  return null;
}
