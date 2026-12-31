import type { Request, Router, Response } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import {
  createCurrentRoleRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import {
  canManageAccount,
  ROLES_MANAGE,
} from "../../auth/user-admin-access.js";
import { auditChange } from "../audit-change.js";
import { databaseLogger } from "../../logging/logger.js";
import {
  canGrantPermissions,
  parseRolePermissions,
  snapshotForNewRoleMember,
  takeRoleFromUser,
} from "../role-grants.js";
import { authenticateJWT, permissionManager } from "./guards.js";

const ACCOUNT_ABOVE = {
  error: "This account has more rights than you",
  code: "ACCOUNT_ABOVE",
};

export function registerRoleMemberRoutes(router: Router): void {
  /**
   * @openapi
   * /rbac/roles/{id}/members:
   *   get:
   *     summary: List the users holding a role
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Role members.
   *       404:
   *         description: Role not found.
   */
  router.get(
    "/roles/:id/members",
    authenticateJWT,
    permissionManager.requirePermission("admin.roles.manage"),
    async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const roleId = parseInt(id, 10);

      if (isNaN(roleId)) {
        return res.status(400).json({ error: "Invalid role ID" });
      }

      try {
        const roleRepository = createCurrentRoleRepository();
        if (!(await roleRepository.findRoleById(roleId))) {
          return res.status(404).json({ error: "Role not found" });
        }
        res.json({ members: await roleRepository.listRoleMembers(roleId) });
      } catch (error) {
        databaseLogger.error("Failed to list role members", error, {
          operation: "list_role_members",
          roleId,
        });
        res.status(500).json({ error: "Failed to list role members" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/users/{userId}/roles:
   *   post:
   *     summary: Assign a role to a user
   *     description: Assigns a role to a user.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: userId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               roleId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Role assigned successfully.
   *       400:
   *         description: Role ID is required.
   *       403:
   *         description: System roles cannot be manually assigned.
   *       404:
   *         description: User or role not found.
   *       409:
   *         description: Role already assigned.
   *       500:
   *         description: Failed to assign role.
   */
  router.post(
    "/users/:userId/roles",
    authenticateJWT,
    permissionManager.requirePermission("admin.roles.manage"),
    async (req: Request, res: Response) => {
      const targetUserId = String(req.params.userId);
      const currentUserId = (req as AuthenticatedRequest).userId;

      try {
        const { roleId } = req.body;

        if (typeof roleId !== "number") {
          return res.status(400).json({ error: "Role ID is required" });
        }

        const targetUser =
          await createCurrentUserRepository().findById(targetUserId);

        if (!targetUser) {
          return res.status(404).json({ error: "User not found" });
        }

        // A role also carries what is shared with it.
        if (
          targetUserId === currentUserId &&
          !(await permissionManager.isAdmin(currentUserId))
        ) {
          return res.status(403).json({
            error: "Someone else has to give you a role",
            code: "OWN_ACCOUNT",
          });
        }
        if (
          !(await canManageAccount(currentUserId, targetUser, ROLES_MANAGE))
        ) {
          return res.status(403).json(ACCOUNT_ABOVE);
        }

        const role = await createCurrentRoleRepository().findRoleById(roleId);

        if (!role) {
          return res.status(404).json({ error: "Role not found" });
        }

        if (role.isSystem) {
          return res.status(403).json({
            error:
              "System roles (admin, user) are automatically assigned and cannot be manually assigned",
          });
        }

        if (
          !(await canGrantPermissions(
            currentUserId,
            parseRolePermissions(role.permissions),
          ))
        ) {
          return res.status(403).json({
            error: "You can only grant permissions you have yourself",
            code: "PERMISSION_NOT_HELD",
          });
        }

        const existing = await createCurrentRoleRepository().findUserRole(
          targetUserId,
          roleId,
        );

        if (existing) {
          return res.status(409).json({ error: "Role already assigned" });
        }

        await createCurrentRoleRepository().assignRoleToUser({
          userId: targetUserId,
          roleId,
          grantedBy: currentUserId,
        });

        await snapshotForNewRoleMember(roleId, targetUserId);

        permissionManager.invalidateUserPermissionCache(targetUserId);
        await auditChange(
          req,
          "assign_role",
          { type: "role", id: roleId, name: role.name },
          {
            targetUserId,
            targetUsername: targetUser.username,
          },
        );
        databaseLogger.info("Role assigned to user", {
          operation: "rbac_role_assign",
          adminId: currentUserId,
          targetUserId,
          roleId,
          roleName: role.name,
        });

        res.json({
          success: true,
          message: "Role assigned successfully",
        });
      } catch (error) {
        databaseLogger.error("Failed to assign role", error, {
          operation: "assign_role",
          targetUserId,
        });
        res.status(500).json({ error: "Failed to assign role" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/users/{userId}/roles/{roleId}:
   *   delete:
   *     summary: Remove a role from a user
   *     description: Removes a role from a user.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: userId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: roleId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Role removed successfully.
   *       400:
   *         description: Invalid role ID.
   *       403:
   *         description: System roles cannot be removed.
   *       404:
   *         description: Role not found.
   *       500:
   *         description: Failed to remove role.
   */
  router.delete(
    "/users/:userId/roles/:roleId",
    authenticateJWT,
    permissionManager.requirePermission("admin.roles.manage"),
    async (req: Request, res: Response) => {
      const targetUserId = String(req.params.userId);
      const roleIdParam = String(req.params.roleId);
      const roleId = parseInt(roleIdParam, 10);

      if (isNaN(roleId)) {
        return res.status(400).json({ error: "Invalid role ID" });
      }

      try {
        const role = await createCurrentRoleRepository().findRoleById(roleId);

        if (!role) {
          return res.status(404).json({ error: "Role not found" });
        }

        if (role.isSystem) {
          return res.status(403).json({
            error:
              "System roles (admin, user) are automatically assigned and cannot be removed",
          });
        }

        const targetUser =
          await createCurrentUserRepository().findById(targetUserId);
        if (!targetUser) {
          return res.status(404).json({ error: "User not found" });
        }
        const actorId = (req as AuthenticatedRequest).userId;
        if (!(await canManageAccount(actorId, targetUser, ROLES_MANAGE))) {
          return res.status(403).json(ACCOUNT_ABOVE);
        }

        await takeRoleFromUser(roleId, targetUserId);

        await auditChange(
          req,
          "remove_role",
          { type: "role", id: roleId, name: role.name },
          {
            targetUserId,
            targetUsername: targetUser.username,
          },
        );
        databaseLogger.info("Role removed from user", {
          operation: "rbac_role_remove",
          adminId: (req as AuthenticatedRequest).userId,
          targetUserId,
          roleId,
        });

        res.json({
          success: true,
          message: "Role removed successfully",
        });
      } catch (error) {
        databaseLogger.error("Failed to remove role", error, {
          operation: "remove_role",
          targetUserId,
          roleId,
        });
        res.status(500).json({ error: "Failed to remove role" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/users/{userId}/roles:
   *   get:
   *     summary: Get user's roles
   *     description: Retrieves a list of roles for a specific user.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: userId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: A list of roles.
   *       403:
   *         description: Access denied.
   *       500:
   *         description: Failed to get user roles.
   */
  router.get(
    "/users/:userId/roles",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const targetUserId = String(req.params.userId);
      const currentUserId = (req as AuthenticatedRequest).userId;

      if (
        targetUserId !== currentUserId &&
        !(await permissionManager.hasPermission(
          currentUserId,
          "admin.users.view",
        ))
      ) {
        return res.status(403).json({ error: "Access denied" });
      }

      try {
        const userRolesList =
          await createCurrentRoleRepository().listUserRoles(targetUserId);

        res.json({ roles: userRolesList });
      } catch (error) {
        databaseLogger.error("Failed to get user roles", error, {
          operation: "get_user_roles",
          targetUserId,
        });
        res.status(500).json({ error: "Failed to get user roles" });
      }
    },
  );
}
