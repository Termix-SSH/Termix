import { authApi, handleApiError } from "@/main-axios";

// ACCOUNTS, INVITES AND ACCESS REVIEW
// ============================================================================

export type UserStatusFilter = "active" | "disabled" | "pending";

export interface UserProfile {
  userId: string;
  username: string;
  display_name: string | null;
  email: string | null;
}

export interface UserProfileUpdate {
  displayName?: string | null;
  email?: string | null;
}

export interface UserInvite {
  id: string;
  note: string | null;
  roleIds: number[];
  makeAdmin: boolean;
  maxUses: number;
  uses: number;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  state: "active" | "revoked" | "expired" | "used";
}

export interface NewUserInvite {
  note?: string;
  roleIds?: number[];
  makeAdmin?: boolean;
  maxUses?: number;
  expiresInHours?: number;
}

export interface CreatedUserInvite {
  id: string;
  /** Shown only once. */
  token: string;
  expiresAt: string;
  maxUses: number;
}

export async function checkUserInvite(
  token: string,
): Promise<{ valid: boolean; state: string }> {
  try {
    const response = await authApi.get(
      `/users/invites/redeem/${encodeURIComponent(token)}`,
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "check invite");
  }
}

export async function acceptUserInvite(
  token: string,
  username: string,
  password: string,
): Promise<{ userId: string }> {
  try {
    const response = await authApi.post(
      `/users/invites/redeem/${encodeURIComponent(token)}/accept`,
      { username, password },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, "accept invite");
  }
}

export type AccessKind = "host" | "folder" | "credential";

export interface AccessReviewRow {
  kind: AccessKind;
  accessId: number;
  targetId: string;
  targetName: string;
  ownerId: string | null;
  ownerUsername: string | null;
  granteeUserId: string | null;
  granteeUsername: string | null;
  granteeRoleId: number | null;
  granteeRoleName: string | null;
  permissionLevel: string;
  grantedBy: string | null;
  grantedByUsername: string | null;
  createdAt: string;
  expiresAt: string | null;
  lastAccessedAt: string | null;
}

export interface AccessReviewFilter {
  kind?: AccessKind;
  userId?: string;
  roleId?: number;
  limit?: number;
  offset?: number;
}
