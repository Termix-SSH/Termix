import type { Router, Response } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { createCurrentRoleRepository } from "../../database/repositories/factory.js";
import { databaseLogger } from "../../logging/logger.js";
import {
  getPermissionCatalog,
  isValidPermission,
} from "../permission-catalog.js";
import {
  auditRoleChange,
  canGrantPermissions,
  parseRolePermissions,
} from "../role-grants.js";
import { pruneGrantsBy } from "../share-access.js";
import { authenticateJWT, permissionManager } from "./guards.js";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function registerRoleRoutes(router: Router): void {
  /**
   * @openapi
   * /rbac/roles:
   *   get:
   *     summary: Get all roles
   *     description: Retrieves a list of all roles.
   *     tags:
   *       - RBAC
   *     responses:
   *       200:
   *         description: A list of roles.
   *       500:
   *         description: Failed to get roles.
   */
  router.get(
    "/roles",
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const rolesList = (await createCurrentRoleRepository().listRoles()).map(
          ({
            id,
            name,
            displayName,
            description,
            isSystem,
            permissions,
            createdAt,
            updatedAt,
          }) => {
            let parsedPermissions: string[] = [];
            try {
              parsedPermissions = permissions
                ? (JSON.parse(permissions) as string[])
                : [];
            } catch {
              parsedPermissions = [];
            }

            return {
              id,
              name,
              displayName,
              description,
              isSystem,
              permissions: parsedPermissions,
              createdAt,
              updatedAt,
            };
          },
        );

        res.json({ roles: rolesList });
      } catch (error) {
        databaseLogger.error("Failed to get roles", error, {
          operation: "get_roles",
        });
        res.status(500).json({ error: "Failed to get roles" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/roles:
   *   post:
   *     summary: Create a new role
   *     description: Creates a new role.
   *     tags:
   *       - RBAC
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               displayName:
   *                 type: string
   *               description:
   *                 type: string
   *     responses:
   *       201:
   *         description: Role created successfully.
   *       400:
   *         description: Invalid request body.
   *       409:
   *         description: A role with this name already exists.
   *       500:
   *         description: Failed to create role.
   */
  router.post(
    "/roles",
    authenticateJWT,
    permissionManager.requirePermission("admin.roles.manage"),
    async (req: AuthenticatedRequest, res: Response) => {
      const { name, displayName, description } = req.body;

      if (!isNonEmptyString(name) || !isNonEmptyString(displayName)) {
        return res.status(400).json({
          error: "Role name and display name are required",
        });
      }

      if (!/^[a-z0-9_-]+$/.test(name)) {
        return res.status(400).json({
          error:
            "Role name must contain only lowercase letters, numbers, underscores, and hyphens",
        });
      }

      try {
        const existing =
          await createCurrentRoleRepository().findRoleByName(name);

        if (existing) {
          return res.status(409).json({
            error: "A role with this name already exists",
          });
        }

        const newRoleId = await createCurrentRoleRepository().createRole({
          name,
          displayName,
          description: description || null,
          isSystem: false,
          permissions: null,
        });
        await auditRoleChange(req, "create_role", newRoleId, name);

        res.status(201).json({
          success: true,
          roleId: newRoleId,
          message: "Role created successfully",
        });
      } catch (error) {
        databaseLogger.error("Failed to create role", error, {
          operation: "create_role",
          roleName: name,
        });
        res.status(500).json({ error: "Failed to create role" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/roles/{id}:
   *   put:
   *     summary: Update a role
   *     description: Updates a role by its ID.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               displayName:
   *                 type: string
   *               description:
   *                 type: string
   *               permissions:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: Permission strings validated against the permissions catalog (wildcards like hosts.* and * allowed).
   *     responses:
   *       200:
   *         description: Role updated successfully.
   *       400:
   *         description: Invalid request body or role ID.
   *       404:
   *         description: Role not found.
   *       500:
   *         description: Failed to update role.
   */
  router.put(
    "/roles/:id",
    authenticateJWT,
    permissionManager.requirePermission("admin.roles.manage"),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const roleId = parseInt(id, 10);
      const { displayName, description, permissions } = req.body;

      if (isNaN(roleId)) {
        return res.status(400).json({ error: "Invalid role ID" });
      }

      if (
        !displayName &&
        description === undefined &&
        permissions === undefined
      ) {
        return res.status(400).json({
          error:
            "At least one field (displayName, description or permissions) is required",
        });
      }

      if (permissions !== undefined) {
        if (
          !Array.isArray(permissions) ||
          permissions.some((perm) => typeof perm !== "string")
        ) {
          return res
            .status(400)
            .json({ error: "permissions must be an array of strings" });
        }

        const invalid = (permissions as string[]).filter(
          (perm) => !isValidPermission(perm),
        );
        if (invalid.length > 0) {
          return res.status(400).json({
            error: "Unknown permissions",
            invalid,
          });
        }
      }

      try {
        const roleRepository = createCurrentRoleRepository();
        const existingRole = await roleRepository.findRoleById(roleId);

        if (!existingRole) {
          return res.status(404).json({ error: "Role not found" });
        }

        if (permissions !== undefined && existingRole.name === "admin") {
          return res.status(400).json({
            error: "The admin role always has every permission",
            code: "ADMIN_ROLE_FIXED",
          });
        }

        if (permissions !== undefined) {
          const held = new Set(parseRolePermissions(existingRole.permissions));
          const added = (permissions as string[]).filter(
            (perm) => !held.has(perm),
          );
          if (!(await canGrantPermissions(req.userId!, added))) {
            return res.status(403).json({
              error: "You can only grant permissions you have yourself",
              code: "PERMISSION_NOT_HELD",
            });
          }
        }

        const updates: {
          displayName?: string;
          description?: string | null;
          permissions?: string | null;
          updatedAt: string;
        } = {
          updatedAt: new Date().toISOString(),
        };

        if (displayName) {
          updates.displayName = displayName;
        }

        if (description !== undefined) {
          updates.description = description || null;
        }

        if (permissions !== undefined) {
          updates.permissions = JSON.stringify(permissions);
        }

        await roleRepository.updateRole(roleId, updates);

        if (permissions !== undefined) {
          const memberIds = await roleRepository.listRoleUserIds(roleId);
          for (const memberId of memberIds) {
            permissionManager.invalidateUserPermissionCache(memberId);
          }
        }
        await auditRoleChange(req, "update_role", roleId, existingRole.name, {
          ...(permissions !== undefined ? { permissions } : {}),
          ...(displayName ? { displayName } : {}),
        });

        res.json({
          success: true,
          message: "Role updated successfully",
        });
      } catch (error) {
        databaseLogger.error("Failed to update role", error, {
          operation: "update_role",
          roleId,
        });
        res.status(500).json({ error: "Failed to update role" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/permissions/catalog:
   *   get:
   *     summary: Get the role permissions catalog
   *     description: Returns the grouped catalog of role permission strings used by the role permissions editor.
   *     tags:
   *       - RBAC
   *     responses:
   *       200:
   *         description: The permissions catalog.
   */
  router.get(
    "/permissions/catalog",
    authenticateJWT,
    async (_req: AuthenticatedRequest, res: Response) => {
      res.json({ catalog: getPermissionCatalog() });
    },
  );

  /**
   * @openapi
   * /rbac/permissions/me:
   *   get:
   *     summary: Get the current user's effective role permissions
   *     description: >
   *       Returns the permission strings granted to the authenticated user
   *       through their roles, plus whether they are an admin. The frontend uses
   *       this to hide UI a user could not use. It is not a security boundary:
   *       every protected route checks again server side.
   *     tags:
   *       - RBAC
   *     responses:
   *       200:
   *         description: The current user's permissions.
   *       401:
   *         description: Not authenticated.
   */
  router.get(
    "/permissions/me",
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response) => {
      const userId = req.userId!;
      try {
        // isAdmin travels with the list because hasPermission() falls back to it
        // on the deny path. Without it the UI would hide things from an admin
        // that the server would allow.
        const [permissions, isAdmin] = await Promise.all([
          permissionManager.getUserPermissions(userId),
          permissionManager.isAdmin(userId),
        ]);
        res.json({ permissions, isAdmin });
      } catch (error) {
        databaseLogger.error("Failed to get current user permissions", error, {
          operation: "get_my_permissions",
          userId,
        });
        res.status(500).json({ error: "Failed to get permissions" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/roles/{id}:
   *   delete:
   *     summary: Delete a role
   *     description: Deletes a role by its ID.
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
   *         description: Role deleted successfully.
   *       400:
   *         description: Invalid role ID.
   *       403:
   *         description: Cannot delete system roles.
   *       404:
   *         description: Role not found.
   *       500:
   *         description: Failed to delete role.
   */
  router.delete(
    "/roles/:id",
    authenticateJWT,
    permissionManager.requirePermission("admin.roles.manage"),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const roleId = parseInt(id, 10);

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
            error: "Cannot delete system roles",
          });
        }

        const { deletedUserIds } =
          await createCurrentRoleRepository().deleteRole(roleId);

        for (const userId of deletedUserIds) {
          permissionManager.invalidateUserPermissionCache(userId);
        }
        await pruneGrantsBy(deletedUserIds);
        await auditRoleChange(req, "delete_role", roleId, role.name, {
          members: deletedUserIds.length,
        });

        res.json({
          success: true,
          message: "Role deleted successfully",
        });
      } catch (error) {
        databaseLogger.error("Failed to delete role", error, {
          operation: "delete_role",
          roleId,
        });
        res.status(500).json({ error: "Failed to delete role" });
      }
    },
  );
}
