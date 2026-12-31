import { isExternalAccount } from "../../auth/external-account.js";
import type { AuthenticatedRequest } from "../../../types/index.js";
import type { RequestHandler, Router } from "express";
import { authLogger } from "../../logging/logger.js";
import { logAudit, getRequestMeta } from "../../audit/audit-logger.js";
import { holdIfNeeded } from "../../auth/admin-holds.js";
import { afterAdminStatusChange } from "../../auth/admin-status.js";
import { AccountError, takeAdminAway } from "../../auth/account-lifecycle.js";
import { accountsAbove, canViewUsers } from "../../auth/user-admin-access.js";
import { isActiveAdmin } from "../../rbac/permission-manager.js";
import { UserKeyManager } from "../../crypto/user-keys.js";
import {
  createCurrentRoleRepository,
  createCurrentUserAuthRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import {
  matchesUserStatus,
  type UserRecord,
  type UserStatusFilter,
} from "../../database/repositories/user-repository.js";
import { promoteToAdmin } from "../admin-role.js";
import { isNonEmptyString } from "../../utils/values.js";
import { getUserByPreferredIdentifier } from "../find-user.js";
import { registerUserAdminAccountRoutes } from "./user-admin-account-routes.js";

/** Who a request body names, by ID or by the older username field. */
function namedUser(body: { userId?: unknown; username?: unknown }) {
  const { userId, username } = body;
  return {
    resolvedUserId: isNonEmptyString(userId) ? userId.trim() : null,
    resolvedUsername: isNonEmptyString(username) ? username.trim() : null,
  };
}

export function registerUserAdminRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /users/list:
   *   get:
   *     summary: List users
   *     description: >
   *       Retrieves users in the system. Without `limit` the full list is
   *       returned, which is what the sharing pickers rely on. Pass `limit`
   *       (and optionally `offset`/`search`) to page through large directories.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: query
   *         name: search
   *         required: false
   *         schema:
   *           type: string
   *         description: Case-insensitive username or display name filter.
   *       - in: query
   *         name: status
   *         required: false
   *         schema:
   *           type: string
   *           enum: [active, disabled, pending]
   *         description: Only accounts in this state. Needs admin.users.view.
   *       - in: query
   *         name: limit
   *         required: false
   *         schema:
   *           type: integer
   *           maximum: 500
   *         description: Page size. Omit to return every user.
   *       - in: query
   *         name: offset
   *         required: false
   *         schema:
   *           type: integer
   *         description: Number of users to skip. Requires `limit`.
   *     responses:
   *       200:
   *         description: A list of users, with the total matching count.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to list users.
   */
  router.get("/list", authenticateJWT, async (req, res) => {
    try {
      const userRepository = createCurrentUserRepository();
      const canView = await canViewUsers((req as AuthenticatedRequest).userId);

      const query = req.query ?? {};
      const search =
        typeof query.search === "string" ? query.search : undefined;
      const status =
        canView &&
        (query.status === "active" ||
          query.status === "disabled" ||
          query.status === "pending")
          ? (query.status as UserStatusFilter)
          : undefined;
      const rawLimit = Number(query.limit);
      // Paging is opt-in: the share pickers fetch the whole list and filter it
      // client-side, so a request without ?limit keeps the original behaviour.
      const paginated = Number.isFinite(rawLimit) && rawLimit > 0;
      const limit = paginated ? Math.min(Math.floor(rawLimit), 500) : 0;
      const rawOffset = Number(query.offset);
      const offset =
        Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;

      let pageUsers: UserRecord[];
      let total: number;
      if (paginated) {
        const page = await userRepository.listPage({
          search,
          status,
          limit,
          offset,
        });
        pageUsers = page.users;
        total = page.total;
      } else {
        const all = await userRepository.listAll();
        const term = search?.trim().toLowerCase();
        pageUsers = all.filter(
          (u) =>
            matchesUserStatus(u, status) &&
            (!term ||
              u.username?.toLowerCase().includes(term) ||
              u.displayName?.toLowerCase().includes(term)),
        );
        total = pageUsers.length;
      }

      const secondFactorUsers = canView
        ? await createCurrentUserAuthRepository().listUserIdsWithSecondFactors()
        : new Set<string>();
      const unlocked = canView
        ? await UserKeyManager.getInstance().usersWithDEK(
            pageUsers.map((u) => u.id),
          )
        : new Set<string>();

      const above = canView
        ? await accountsAbove((req as AuthenticatedRequest).userId, pageUsers)
        : new Set<string>();

      res.json({
        users: pageUsers.map((u) => ({
          userId: u.id,
          username: u.username,
          is_admin: u.isAdmin,
          is_external: isExternalAccount(u),
          password_hash: u.passwordHash ? "set" : null,
          // Management-only details stay admin-eyes-only; regular users hit
          // this route to pick sharing targets.
          display_name: u.displayName ?? null,
          disabled: !!u.disabledAt,
          ...(canView
            ? {
                // Holds admin rights the caller lacks, so can't be changed.
                above_caller: above.has(u.id),
                data_unlocked: unlocked.has(u.id),
                second_factor_enabled: secondFactorUsers.has(u.id),
                email: u.email ?? null,
                disabled_at: u.disabledAt ?? null,
                disabled_reason: u.disabledReason ?? null,
                last_login_at: u.lastLoginAt ?? null,
                registered_at: u.registeredAt,
              }
            : {}),
        })),
        total,
        ...(paginated ? { limit, offset } : {}),
      });
    } catch (err) {
      authLogger.error("Failed to list users", err);
      res.status(500).json({ error: "Failed to list users" });
    }
  });

  /**
   * @openapi
   * /users/make-admin:
   *   post:
   *     summary: Make user admin
   *     description: Grants admin privileges to a user.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               userId:
   *                 type: string
   *                 description: Preferred unique user identifier.
   *               username:
   *                 type: string
   *                 description: Legacy fallback identifier.
   *     responses:
   *       200:
   *         description: User is now an admin.
   *       400:
   *         description: User ID or username is required, or the user is already an admin.
   *       403:
   *         description: Not authorized.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to make user admin.
   */
  router.post("/make-admin", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    const { resolvedUserId, resolvedUsername } = namedUser(req.body);

    if (!resolvedUserId && !resolvedUsername) {
      return res.status(400).json({ error: "User ID or username is required" });
    }

    try {
      const userRepository = createCurrentUserRepository();
      const adminUser = await userRepository.findById(userId);
      if (!isActiveAdmin(adminUser)) {
        return res.status(403).json({ error: "Not authorized" });
      }

      const targetUser = await getUserByPreferredIdentifier(
        userRepository,
        resolvedUserId,
        resolvedUsername,
      );
      if (!targetUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (targetUser.isAdmin) {
        return res.status(400).json({ error: "User is already an admin" });
      }

      if (
        await holdIfNeeded(req, res, {
          kind: "make_admin",
          payload: { userId: targetUser.id },
          summary: `make ${targetUser.username} an admin`,
          requesterId: userId,
        })
      ) {
        return;
      }

      await promoteToAdmin(userId, targetUser.id, getRequestMeta(req));

      res.json({ message: `User ${targetUser.username} is now an admin` });
    } catch (err) {
      authLogger.error("Failed to make user admin", err);
      res.status(500).json({ error: "Failed to make user admin" });
    }
  });

  /**
   * @openapi
   * /users/remove-admin:
   *   post:
   *     summary: Remove admin status
   *     description: Revokes admin privileges from a user.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               userId:
   *                 type: string
   *                 description: Preferred unique user identifier.
   *               username:
   *                 type: string
   *                 description: Legacy fallback identifier.
   *     responses:
   *       200:
   *         description: Admin status removed from user.
   *       400:
   *         description: User ID or username is required, or cannot remove your own admin status.
   *       403:
   *         description: Not authorized.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to remove admin status.
   */
  router.post("/remove-admin", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    const { resolvedUserId, resolvedUsername } = namedUser(req.body);

    if (!resolvedUserId && !resolvedUsername) {
      return res.status(400).json({ error: "User ID or username is required" });
    }

    try {
      const userRepository = createCurrentUserRepository();
      const adminUser = await userRepository.findById(userId);
      if (!isActiveAdmin(adminUser)) {
        return res.status(403).json({ error: "Not authorized" });
      }

      if (
        (resolvedUserId && adminUser.id === resolvedUserId) ||
        (resolvedUsername && adminUser.username === resolvedUsername)
      ) {
        return res
          .status(400)
          .json({ error: "Cannot remove your own admin status" });
      }

      const targetUser = await getUserByPreferredIdentifier(
        userRepository,
        resolvedUserId,
        resolvedUsername,
      );
      if (!targetUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (!targetUser.isAdmin) {
        return res.status(400).json({ error: "User is not an admin" });
      }

      await takeAdminAway(targetUser.id, "Cannot remove the last admin", () =>
        userRepository.update(targetUser.id, { isAdmin: false }),
      );

      try {
        await createCurrentRoleRepository().switchUserRoleName({
          userId: targetUser.id,
          addRoleName: "user",
          removeRoleName: "admin",
          grantedBy: userId,
        });
      } catch (roleError) {
        authLogger.error(
          "Failed to sync user role on remove-admin",
          roleError,
          {
            operation: "remove_admin_role_sync",
            userId: targetUser.id,
          },
        );
      }

      await afterAdminStatusChange(targetUser.id, false);

      authLogger.info("Admin privileges revoked", {
        operation: "admin_revoke",
        adminId: userId,
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
      });

      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId,
        username: adminUser.username ?? userId,
        action: "remove_admin",
        resourceType: "user",
        resourceId: targetUser.id,
        resourceName: targetUser.username,
        ipAddress,
        userAgent,
        success: true,
      });

      res.json({
        message: `Admin status removed from ${targetUser.username}`,
      });
    } catch (err) {
      if (err instanceof AccountError) {
        return res.status(400).json({ error: err.message });
      }
      authLogger.error("Failed to remove admin status", err);
      res.status(500).json({ error: "Failed to remove admin status" });
    }
  });

  registerUserAdminAccountRoutes(router, authenticateJWT);
}
