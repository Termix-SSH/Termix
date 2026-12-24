import type { Request, Response, NextFunction } from "express";
import {
  createCurrentAccessReviewRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
  createCurrentUserRepository,
  createCurrentHostResolutionRepository,
} from "../database/repositories/factory.js";
import { strongerGrant } from "../database/repositories/rbac-access-repository.js";
import { databaseLogger } from "../logging/logger.js";
import { coreTimers } from "../schedule/timers.js";
import { adminHostBypassEnabled } from "../auth/user-access-settings.js";

interface AuthenticatedRequest extends Request {
  userId?: string;
  dataKey?: Buffer;
}

const SHARE_PERMISSION_LEVELS = ["connect", "view", "edit", "manage"] as const;

type SharePermissionLevel = (typeof SHARE_PERMISSION_LEVELS)[number];

type HostAction = SharePermissionLevel | "delete";

const LEVEL_RANK: Record<SharePermissionLevel, number> = {
  connect: 1,
  view: 2,
  edit: 3,
  manage: 4,
};

function normalizeSharePermissionLevel(
  level: string | null | undefined,
): SharePermissionLevel {
  return SHARE_PERMISSION_LEVELS.includes(level as SharePermissionLevel)
    ? (level as SharePermissionLevel)
    : "connect";
}

export interface HostAccessInfo {
  hasAccess: boolean;
  isOwner: boolean;
  isShared: boolean;
  isAdminBypass?: boolean;
  permissionLevel?: SharePermissionLevel;
  expiresAt?: string | null;
}

/** What the roles of an account add up to. */
function rolePermissions(
  user: Parameters<typeof isActiveAdmin>[0] & { id?: string },
  records: Array<{ roleName: string; permissions: string | null }>,
): string[] {
  // A disabled account holds nothing.
  if (!user || user.disabledAt) return [];
  const permissions = new Set<string>();
  for (const record of records) {
    // The admin role only counts while the admin flag is set.
    if (record.roleName === "admin" && !user.isAdmin) continue;
    // A role can legitimately have no permissions column yet.
    if (!record.permissions) continue;
    try {
      const parsed = JSON.parse(record.permissions) as unknown;
      if (!Array.isArray(parsed)) throw new Error("Not a list");
      for (const permission of parsed) {
        if (typeof permission === "string") permissions.add(permission);
      }
    } catch (error) {
      databaseLogger.warn("Failed to parse role permissions", {
        operation: "get_user_permissions",
        userId: user.id,
        role: record.roleName,
        error,
      });
    }
  }
  return [...permissions];
}

/** Whether the list holds the permission itself or a wildcard above it. */
function grantsPermission(held: string[], permission: string): boolean {
  if (held.includes("*") || held.includes(permission)) return true;
  const parts = permission.split(".");
  return parts.some((_, i) =>
    held.includes(`${parts.slice(0, i + 1).join(".")}.*`),
  );
}

/** How often the last use of a grant is saved. */
const GRANT_USE_INTERVAL_MS = 60_000;

const NO_ACCESS: HostAccessInfo = {
  hasAccess: false,
  isOwner: false,
  isShared: false,
};

class PermissionManager {
  private static instance: PermissionManager;
  private permissionCache: Map<
    string,
    { permissions: string[]; timestamp: number }
  >;
  private readonly CACHE_TTL = 5 * 60 * 1000;

  private constructor() {
    this.permissionCache = new Map();

    coreTimers.every(60 * 1000, () => this.cleanupExpiredAccess(), {
      id: "host_access_cleanup",
    });

    // Entries expire on read against their own timestamp, so this sweep only
    // has to drop ones nobody has come back for. Flushing the whole map on a
    // timer instead expired every active user at the same instant, so each
    // sweep was followed by a burst of simultaneous role lookups.
    coreTimers.every(this.CACHE_TTL, () => this.evictExpiredPermissions());
  }

  static getInstance(): PermissionManager {
    if (!this.instance) {
      this.instance = new PermissionManager();
    }
    return this.instance;
  }

  private async cleanupExpiredAccess(): Promise<void> {
    await createCurrentRbacAccessRepository().deleteExpiredHostAccess();
    await createCurrentAccessReviewRepository().deleteExpired();
  }

  private evictExpiredPermissions(): void {
    const now = Date.now();
    for (const [userId, entry] of this.permissionCache) {
      if (now - entry.timestamp >= this.CACHE_TTL) {
        this.permissionCache.delete(userId);
      }
    }
  }

  invalidateUserPermissionCache(userId: string): void {
    this.permissionCache.delete(userId);
  }

  async getUserPermissions(userId: string): Promise<string[]> {
    const cached = this.permissionCache.get(userId);
    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
      return cached.permissions;
    }

    try {
      const [user, userRoleRecords] = await Promise.all([
        createCurrentUserRepository().findById(userId),
        createCurrentRoleRepository().listUserRolePermissions(userId),
      ]);

      const permissionsArray = rolePermissions(user, userRoleRecords);

      this.permissionCache.set(userId, {
        permissions: permissionsArray,
        timestamp: Date.now(),
      });

      return permissionsArray;
    } catch (error) {
      databaseLogger.error("Failed to get user permissions", error, {
        operation: "get_user_permissions",
        userId,
      });
      return [];
    }
  }

  async hasPermission(userId: string, permission: string): Promise<boolean> {
    const userPermissions = await this.getUserPermissions(userId);

    if (grantsPermission(userPermissions, permission)) return true;

    // Checked last: it costs a query and only matters on the deny path.
    return this.isAdmin(userId);
  }

  /** hasPermission for every account, in two queries. */
  async usersWithPermission(permission: string): Promise<Set<string>> {
    const [users, records] = await Promise.all([
      createCurrentUserRepository().listAll(),
      createCurrentRoleRepository().listAllUserRolePermissions(),
    ]);
    const byUser = new Map<string, typeof records>();
    for (const record of records) {
      const own = byUser.get(record.userId);
      if (own) own.push(record);
      else byUser.set(record.userId, [record]);
    }
    return new Set(
      users
        .filter(
          (user) =>
            isActiveAdmin(user) ||
            grantsPermission(
              rolePermissions(user, byUser.get(user.id) ?? []),
              permission,
            ),
        )
        .map((user) => user.id),
    );
  }

  async canAccessHost(
    userId: string,
    hostId: number,
    action: HostAction = "connect",
  ): Promise<HostAccessInfo> {
    try {
      const hostResolutionRepository = createCurrentHostResolutionRepository();

      if (await hostResolutionRepository.isHostOwnedByUser(hostId, userId)) {
        return {
          hasAccess: true,
          isOwner: true,
          isShared: false,
        };
      }

      const roleIds =
        await createCurrentRoleRepository().listUserRoleIds(userId);

      const access =
        await createCurrentRbacAccessRepository().findActiveHostAccess(
          hostId,
          userId,
          roleIds,
        );

      if (access) {
        const ownerId = await hostResolutionRepository.findHostOwnerId(hostId);

        if (ownerId === userId) {
          return {
            hasAccess: true,
            isOwner: true,
            isShared: false,
          };
        }

        const grantedLevel = normalizeSharePermissionLevel(
          access.permissionLevel,
        );

        if (
          action === "delete" ||
          LEVEL_RANK[grantedLevel] < LEVEL_RANK[action]
        ) {
          if (await this.hasAdminBypass(userId)) {
            return this.adminBypassAccess();
          }
          return {
            hasAccess: false,
            isOwner: false,
            isShared: true,
            permissionLevel: grantedLevel,
            expiresAt: access.expiresAt,
          };
        }

        // A page that polls asks about the same host all the time.
        const lastUsed = Date.parse(access.lastAccessedAt ?? "") || 0;
        if (
          action === "connect" &&
          Date.now() - lastUsed > GRANT_USE_INTERVAL_MS
        ) {
          try {
            await createCurrentRbacAccessRepository().touchHostAccess(
              access.id,
            );
          } catch (error) {
            databaseLogger.warn("Failed to update host access timestamp", {
              operation: "update_host_access_timestamp",
              error,
            });
          }
        }

        return {
          hasAccess: true,
          isOwner: false,
          isShared: true,
          permissionLevel: grantedLevel,
          expiresAt: access.expiresAt,
        };
      }

      if (await this.hasAdminBypass(userId)) {
        return this.adminBypassAccess();
      }

      return NO_ACCESS;
    } catch (error) {
      databaseLogger.error("Failed to check host access", error, {
        operation: "can_access_host",
        userId,
        hostId,
        action,
      });
      return NO_ACCESS;
    }
  }

  /**
   * canAccessHost for many hosts: the lookups happen once, and the answer is a
   * function that needs no more of them. Every list uses this, since asking
   * canAccessHost per host costs up to four queries each.
   *
   * Not for opening a connection: it does not note that a grant was used.
   */
  async hostAccessChecker(
    userId: string,
  ): Promise<(hostId: number, action?: HostAction) => HostAccessInfo> {
    try {
      const bypass = (await this.hasAdminBypass(userId))
        ? this.adminBypassAccess()
        : null;
      const owned =
        await createCurrentHostResolutionRepository().listOwnedHostIds(userId);
      const roleIds =
        await createCurrentRoleRepository().listUserRoleIds(userId);
      const grants = new Map<
        number,
        { permissionLevel: string; expiresAt: string | null }
      >();
      for (const grant of await createCurrentRbacAccessRepository().listVisibleHostAccessEntries(
        userId,
        roleIds,
      )) {
        const current = grants.get(grant.hostId);
        grants.set(
          grant.hostId,
          current ? strongerGrant(current, grant) : grant,
        );
      }

      return (hostId, action = "connect") => {
        if (owned.has(hostId)) {
          return { hasAccess: true, isOwner: true, isShared: false };
        }
        const grant = grants.get(hostId);
        if (!grant) return bypass ?? NO_ACCESS;
        const level = normalizeSharePermissionLevel(grant.permissionLevel);
        const enough =
          action !== "delete" && LEVEL_RANK[level] >= LEVEL_RANK[action];
        if (!enough && bypass) return bypass;
        return {
          hasAccess: enough,
          isOwner: false,
          isShared: true,
          permissionLevel: level,
          expiresAt: grant.expiresAt,
        };
      };
    } catch (error) {
      databaseLogger.error("Failed to check access to a list of hosts", error, {
        operation: "host_access_checker",
        userId,
      });
      // Fail closed: showing nothing is safer than showing someone else's hosts.
      return () => NO_ACCESS;
    }
  }

  /** The subset of `hostIds` this user may connect to. */
  async filterAccessibleHostIds(
    userId: string,
    hostIds: number[],
  ): Promise<Set<number>> {
    if (hostIds.length === 0) return new Set();
    const access = await this.hostAccessChecker(userId);
    return new Set(hostIds.filter((id) => access(id).hasAccess));
  }

  // Admins get owner-equivalent access to every host; each connect is
  // audit-logged in the host resolver.
  private adminBypassAccess(): HostAccessInfo {
    return {
      hasAccess: true,
      isOwner: false,
      isShared: false,
      isAdminBypass: true,
      permissionLevel: "manage",
    };
  }

  /** Admins reach every host unless an admin turned that off. */
  async hasAdminBypass(userId: string): Promise<boolean> {
    if (!adminHostBypassEnabled()) return false;
    return this.isAdmin(userId);
  }

  async isAdmin(userId: string): Promise<boolean> {
    try {
      // The flag is the one source of truth; the admin role follows it.
      const user = await createCurrentUserRepository().findById(userId);
      return isActiveAdmin(user);
    } catch (error) {
      databaseLogger.error("Failed to check admin status", error, {
        operation: "is_admin",
        userId,
      });
      return false;
    }
  }

  requirePermission(permission: string) {
    return async (
      req: AuthenticatedRequest,
      res: Response,
      next: NextFunction,
    ) => {
      const userId = req.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const hasPermission = await this.hasPermission(userId, permission);

      if (!hasPermission) {
        databaseLogger.warn("Permission denied", {
          operation: "permission_check",
          userId,
          permission,
          path: req.path,
        });

        return res.status(403).json({
          error: "Insufficient permissions",
          required: permission,
        });
      }

      next();
    };
  }

  requireHostAccess(
    hostIdParam: string = "id",
    action: HostAction = "connect",
  ) {
    return async (
      req: AuthenticatedRequest,
      res: Response,
      next: NextFunction,
    ) => {
      const userId = req.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const hostIdValue = Array.isArray(req.params[hostIdParam])
        ? req.params[hostIdParam][0]
        : req.params[hostIdParam];
      const hostId = parseInt(hostIdValue, 10);

      if (isNaN(hostId)) {
        return res.status(400).json({ error: "Invalid host ID" });
      }

      const accessInfo = await this.canAccessHost(userId, hostId, action);

      if (!accessInfo.hasAccess) {
        databaseLogger.warn("Host access denied", {
          operation: "host_access_check",
          userId,
          hostId,
          action,
        });

        return res.status(403).json({
          error: "Access denied to host",
          hostId,
          action,
        });
      }

      (req as unknown as { hostAccessInfo: HostAccessInfo }).hostAccessInfo =
        accessInfo;

      next();
    };
  }

  requireAdmin() {
    return async (
      req: AuthenticatedRequest,
      res: Response,
      next: NextFunction,
    ) => {
      const userId = req.userId;

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const isAdmin = await this.isAdmin(userId);

      if (!isAdmin) {
        databaseLogger.warn("Admin access denied", {
          operation: "admin_check",
          userId,
          path: req.path,
        });

        return res.status(403).json({ error: "Admin access required" });
      }

      next();
    };
  }
}

/** An admin whose account is on. */
export function isActiveAdmin(
  user:
    { isAdmin?: boolean | null; disabledAt?: string | null } | null | undefined,
): boolean {
  return !!user?.isAdmin && !user.disabledAt;
}

export { PermissionManager, SHARE_PERMISSION_LEVELS };
export type { SharePermissionLevel };
