// Core's admin routes act on another user's data when this header names them.
const ADMIN_TARGET_USER_HEADER = "X-Admin-Target-User";

export function adminOptions(targetUserId: string) {
  return { headers: { [ADMIN_TARGET_USER_HEADER]: targetUserId } };
}
