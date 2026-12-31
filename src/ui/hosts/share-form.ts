import { getUserList } from "@/api/user-management-api";
import { getRoles, type ShareTarget } from "@/api/rbac-api";
import { getUserInfo } from "@/api/auth-api";

/** What the share screens of hosts, folders and credentials have in common. */

export const EXPIRY_PRESETS = [
  { key: "never", hours: null },
  { key: "oneHour", hours: 1 },
  { key: "oneDay", hours: 24 },
  { key: "sevenDays", hours: 24 * 7 },
  { key: "thirtyDays", hours: 24 * 30 },
  { key: "custom", hours: undefined },
] as const;

export type ExpiryPresetKey = (typeof EXPIRY_PRESETS)[number]["key"];

/** How long a share lasts. Undefined is forever, or a custom time not filled in. */
export function shareHours(
  preset: ExpiryPresetKey,
  customHours: string,
): number | undefined {
  if (preset === "custom") {
    const hours = Number(customHours);
    return Number.isFinite(hours) && hours > 0 ? hours : undefined;
  }
  return EXPIRY_PRESETS.find((p) => p.key === preset)?.hours ?? undefined;
}

export interface ShareUser {
  id: string;
  username: string;
}

export interface ShareRole {
  id: number;
  name: string;
  displayName?: string;
}

/** Everyone a thing can be shared with. Nobody shares with themselves. */
export async function loadShareRecipients(): Promise<{
  users: ShareUser[];
  roles: ShareRole[];
}> {
  const [users, roles, me] = await Promise.all([
    getUserList(),
    getRoles(),
    getUserInfo().catch(() => null),
  ]);
  return {
    users: (users.users ?? [])
      .map((u) => ({ id: String(u.userId), username: u.username }))
      .filter((u) => u.id !== String(me?.userId)),
    roles: (roles.roles ?? [])
      .filter((r) => !r.isSystem)
      .map((r) => ({
        id: Number(r.id),
        name: r.name,
        displayName: r.displayName,
      })),
  };
}

export function shareTargets(
  userIds: Set<string>,
  roleIds: Set<number>,
): ShareTarget[] {
  return [
    ...Array.from(userIds, (id) => ({ type: "user" as const, id })),
    ...Array.from(roleIds, (id) => ({ type: "role" as const, id })),
  ];
}
