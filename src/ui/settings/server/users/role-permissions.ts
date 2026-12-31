import type { Role } from "@/api/types";

export function rolePermissions(role: Role): string[] {
  if (Array.isArray(role.permissions)) return role.permissions;
  if (typeof role.permissions === "string") {
    try {
      return JSON.parse(role.permissions) as string[];
    } catch {
      return [];
    }
  }
  return [];
}
