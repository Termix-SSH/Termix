import crypto from "crypto";
import { nanoid } from "nanoid";
import type { Request } from "express";
import {
  createCurrentRoleRepository,
  createCurrentUserInviteRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { isUsernameTaken } from "../database/repositories/user-repository.js";
import { authLogger } from "../logging/logger.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../audit/audit-logger.js";
import { hashPassword, PasswordBusyError } from "../auth/passwords.js";
import { hashToken } from "../crypto/token-hash.js";
import { checkNewPassword } from "./password-rules.js";
import { actorHas, USERS_MANAGE } from "../auth/user-admin-access.js";
import { AuthManager } from "../auth/auth-manager.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { DatabaseSaveTrigger } from "../database/database-save-trigger.js";
import { createHold, getHoldSettings } from "../auth/admin-holds.js";
import { promoteToAdmin } from "./admin-role.js";

const INVITE_MAX_USES = 100;
const INVITE_MAX_HOURS = 24 * 30;
const INVITE_DEFAULT_HOURS = 72;

/** Role ids from a request body, or an error message. */
function readRoleIds(raw: unknown): number[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((id) => !Number.isInteger(id))) {
    return "roleIds must be a list of role ids";
  }
  return Array.from(new Set(raw as number[]));
}

export function parseRoleIds(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is number => Number.isInteger(id))
      : [];
  } catch {
    return [];
  }
}

export function inviteState(invite: {
  revokedAt: string | null;
  expiresAt: string;
  uses: number;
  maxUses: number;
}): "active" | "revoked" | "expired" | "used" {
  if (invite.revokedAt) return "revoked";
  if (new Date(invite.expiresAt).getTime() <= Date.now()) return "expired";
  if (invite.uses >= invite.maxUses) return "used";
  return "active";
}

/** Gives a new account the invite's roles and fills its shared secrets. */
async function applyInviteRoles(
  userId: string,
  roleIds: number[],
  grantedBy: string | null,
): Promise<void> {
  const roles = createCurrentRoleRepository();
  for (const roleId of roleIds) {
    const role = await roles.findRoleById(roleId);
    if (!role || role.isSystem) continue;
    await roles.assignRoleToUser({
      userId,
      roleId,
      grantedBy: grantedBy ?? userId,
    });
    try {
      const { SharedHostSecretsManager } =
        await import("../rbac/shared-host-secrets-manager.js");
      await SharedHostSecretsManager.getInstance().snapshotForRoleMember(
        roleId,
        userId,
      );
      const { SharedCredentialSecretsManager } =
        await import("../rbac/shared-credential-secrets-manager.js");
      await SharedCredentialSecretsManager.getInstance().snapshotForRoleMember(
        roleId,
        userId,
      );
    } catch (error) {
      authLogger.warn("Failed to share role secrets with an invited user", {
        operation: "invite_role_snapshot",
        userId,
        roleId,
        error,
      });
    }
  }
  PermissionManager.getInstance().invalidateUserPermissionCache(userId);
}

/** Makes an invite link. The token is in the answer and nowhere else. */
export async function createInvite(
  req: Request,
  actorId: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const permissions = PermissionManager.getInstance();
  const actorIsAdmin = await permissions.isAdmin(actorId);

  const makeAdmin = body.makeAdmin === true;
  if (makeAdmin && !actorIsAdmin) {
    return {
      status: 403,
      body: { error: "Only admins can invite another admin" },
    };
  }

  const roleIds = readRoleIds(body.roleIds);
  if (typeof roleIds === "string") {
    return { status: 400, body: { error: roleIds } };
  }
  const roles = createCurrentRoleRepository();
  for (const roleId of roleIds) {
    const role = await roles.findRoleById(roleId);
    if (!role || role.isSystem) {
      return { status: 400, body: { error: "Unknown role" } };
    }
    if (!actorIsAdmin) {
      let held: string[] = [];
      try {
        held = JSON.parse(role.permissions ?? "[]") as string[];
      } catch {
        held = [];
      }
      for (const permission of held) {
        if (!(await permissions.hasPermission(actorId, permission))) {
          return {
            status: 403,
            body: {
              error: "You can only grant permissions you have yourself",
              code: "PERMISSION_NOT_HELD",
            },
          };
        }
      }
    }
  }

  const maxUses =
    body.maxUses === undefined ? 1 : Math.floor(Number(body.maxUses));
  if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > INVITE_MAX_USES) {
    return {
      status: 400,
      body: { error: `maxUses must be 1 to ${INVITE_MAX_USES}` },
    };
  }
  const hours =
    body.expiresInHours === undefined
      ? INVITE_DEFAULT_HOURS
      : Math.floor(Number(body.expiresInHours));
  if (!Number.isFinite(hours) || hours < 1 || hours > INVITE_MAX_HOURS) {
    return {
      status: 400,
      body: { error: `expiresInHours must be 1 to ${INVITE_MAX_HOURS}` },
    };
  }
  const note =
    typeof body.note === "string" && body.note.trim()
      ? body.note.trim().slice(0, 200)
      : null;

  const token = `tmi_${crypto.randomBytes(24).toString("base64url")}`;
  const invite = await createCurrentUserInviteRepository().create({
    id: nanoid(),
    tokenHash: hashToken(token),
    note,
    roleIds: roleIds.length ? JSON.stringify(roleIds) : null,
    makeAdmin,
    maxUses,
    uses: 0,
    createdBy: actorId,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
  });

  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId: actorId,
    username: await getAuditUsername(actorId),
    action: "create_user_invite",
    resourceType: "invite",
    resourceId: invite.id,
    resourceName: note ?? invite.id,
    details: JSON.stringify({ roleIds, makeAdmin, maxUses, hours }),
    ipAddress,
    userAgent,
    success: true,
  });

  return {
    status: 200,
    body: {
      id: invite.id,
      token,
      expiresAt: invite.expiresAt,
      maxUses,
    },
  };
}

/** Whether whoever made an invite could still make it now. */
export async function inviterStillMay(invite: {
  createdBy: string | null;
  makeAdmin: boolean;
}): Promise<boolean> {
  if (!invite.createdBy) return false;
  const inviter = await createCurrentUserRepository().findById(
    invite.createdBy,
  );
  if (!inviter || inviter.disabledAt) return false;
  return invite.makeAdmin
    ? PermissionManager.getInstance().isAdmin(inviter.id)
    : actorHas(inviter.id, USERS_MANAGE);
}

/** Makes the account an invite link is for, or leaves nothing behind. */
export async function acceptInvite(
  req: Request,
  token: string,
  username: string,
  password: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const invites = createCurrentUserInviteRepository();
  const users = createCurrentUserRepository();
  let claimedId: string | null = null;
  let createdId: string | null = null;
  try {
    const invite = await invites.findByTokenHash(hashToken(token));
    if (
      !invite ||
      inviteState(invite) !== "active" ||
      !(await inviterStillMay(invite))
    ) {
      return {
        status: 404,
        body: {
          error: "This invite link can't be used",
          code: "INVITE_INVALID",
        },
      };
    }
    if (await users.findByUsername(username)) {
      return { status: 409, body: { error: "Username already exists" } };
    }
    const problem = await checkNewPassword(password);
    if (problem) return { status: 400, body: { ...problem } };
    if (!(await invites.claimUse(invite.id))) {
      return {
        status: 404,
        body: {
          error: "This invite link can't be used",
          code: "INVITE_INVALID",
        },
      };
    }
    claimedId = invite.id;

    const id = nanoid();
    await users.create({
      id,
      username,
      passwordHash: await hashPassword(password),
      isAdmin: false,
    });
    createdId = id;
    await createCurrentRoleRepository().assignRoleNameToUser({
      userId: id,
      roleName: "user",
      grantedBy: invite.createdBy ?? id,
    });
    await AuthManager.getInstance().registerUser(id, password);
    await applyInviteRoles(id, parseRoleIds(invite.roleIds), invite.createdBy);

    // An admin invite still goes through the cooling-off wait.
    if (invite.makeAdmin && invite.createdBy) {
      const holds = await getHoldSettings();
      if (holds.active) {
        await createHold({
          kind: "make_admin",
          payload: { userId: id },
          summary: `make ${username} an admin (invite)`,
          requesterId: invite.createdBy,
          minutes: holds.minutes,
          req,
        });
      } else {
        await promoteToAdmin(invite.createdBy, id, getRequestMeta(req));
      }
    }
    await DatabaseSaveTrigger.forceSave("invite_accept").catch(() => {});

    const { ipAddress, userAgent } = getRequestMeta(req);
    await logAudit({
      userId: id,
      username,
      action: "accept_user_invite",
      resourceType: "user",
      resourceId: id,
      resourceName: username,
      details: JSON.stringify({ inviteId: invite.id }),
      ipAddress,
      userAgent,
      success: true,
    });
    return { status: 200, body: { message: "Account created", userId: id } };
  } catch (err) {
    if (createdId) {
      await users.delete(createdId).catch(() => {});
    }
    if (claimedId) {
      await invites.releaseUse(claimedId).catch(() => {});
    }
    if (isUsernameTaken(err)) {
      return { status: 409, body: { error: "Username already exists" } };
    }
    if (err instanceof PasswordBusyError) {
      return { status: 503, body: { error: err.message, code: "SERVER_BUSY" } };
    }
    authLogger.error("Failed to accept an invite", err);
    return { status: 500, body: { error: "Failed to make the account" } };
  }
}
