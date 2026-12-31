import type { UserInfo } from "@/api/types";
import type { AdminUser } from "@/settings/server/users/shared";

/** A user list row as the admin screens use it. */
export function toAdminUser(user: UserInfo): AdminUser {
  const extra = user as UserInfo & {
    password_hash?: string;
    data_unlocked?: boolean;
    display_name?: string | null;
    email?: string | null;
    disabled?: boolean;
    disabled_reason?: string | null;
    last_login_at?: string | null;
    above_caller?: boolean;
  };
  return {
    id: user.userId,
    username: user.username,
    isAdmin: user.is_admin,
    isExternal: user.is_external ?? false,
    passwordHash: extra.password_hash,
    dataUnlocked: extra.data_unlocked,
    secondFactorEnabled: user.second_factor_enabled,
    displayName: extra.display_name ?? null,
    email: extra.email ?? null,
    disabled: !!extra.disabled,
    disabledReason: extra.disabled_reason ?? null,
    lastLoginAt: extra.last_login_at ?? null,
    aboveCaller: !!extra.above_caller,
  };
}

/** Saves a file the server sent. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
