import type { RequestHandler, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import { endSocketsWhere } from "../../auth/socket-sessions.js";
import { createCurrentUserRepository } from "../../database/repositories/factory.js";
import {
  addressInList,
  addressListError,
  plainAddress,
  readAddressList,
} from "../../http/address-list.js";
import {
  getAllowedAddresses,
  isAddressAllowed,
  isAdminAddressAllowed,
  isTurnedOff,
  saveAllowedAddresses,
} from "../../http/allowed-addresses.js";
import { getClientIp } from "../../http/request-origin.js";
import { authLogger } from "../../logging/logger.js";

/** Sockets already open from an address that may not be used any more. */
async function closeRefusedSockets(): Promise<void> {
  const admins = new Set(
    (await createCurrentUserRepository().listAll())
      .filter((user) => user.isAdmin)
      .map((user) => user.id),
  );
  endSocketsWhere(
    ({ address, userId }) =>
      address !== undefined &&
      (!isAddressAllowed(address) ||
        (admins.has(userId) && !isAdminAddressAllowed(address))),
  );
}

export function registerAllowedAddressRoutes(
  router: Router,
  requireAdmin: RequestHandler,
): void {
  /**
   * @openapi
   * /users/allowed-addresses:
   *   get:
   *     summary: Get the allowed addresses (admin only)
   *     description: The addresses this server may be used from. An empty list means from anywhere.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: The scope (all or admins), the addresses, your own address, whether the check is turned off by ALLOWED_ADDRESSES_OFF, and whether TRUSTED_PROXIES is set.
   *       403:
   *         description: Admin access required.
   */
  router.get("/allowed-addresses", requireAdmin, (req, res) => {
    res.json({
      ...getAllowedAddresses(),
      yourAddress: plainAddress(getClientIp(req)),
      turnedOff: isTurnedOff(),
      trustedProxiesSet: !!process.env.TRUSTED_PROXIES?.trim(),
    });
  });

  /**
   * @openapi
   * /users/allowed-addresses:
   *   put:
   *     summary: Set the allowed addresses (admin only)
   *     description: Limits the whole server or only admin accounts to some addresses. A list without your own address is refused unless force is true. Open sockets from other addresses are closed. ALLOWED_ADDRESSES_OFF=true turns the check off.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - scope
   *               - addresses
   *             properties:
   *               scope:
   *                 type: string
   *                 enum: [all, admins]
   *               addresses:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: IP addresses and CIDR ranges, IPv4 and IPv6.
   *               force:
   *                 type: boolean
   *                 description: Save it even when it locks you out.
   *     responses:
   *       200:
   *         description: Saved. Returns the scope and the cleaned addresses.
   *       400:
   *         description: Something on the list is not an address or a range.
   *       403:
   *         description: Admin access required.
   *       409:
   *         description: Your own address is not on the list and force is not set.
   */
  router.put("/allowed-addresses", requireAdmin, async (req, res) => {
    const { scope, addresses, force } = req.body ?? {};
    if (scope !== "all" && scope !== "admins") {
      return res.status(400).json({ error: "scope must be all or admins" });
    }
    const list = readAddressList(addresses);
    const problem = addressListError(list);
    if (!list || problem) {
      return res.status(400).json({ error: problem, code: "INVALID_ADDRESS" });
    }
    const yourAddress = plainAddress(getClientIp(req));
    const lockedOut =
      list.addresses.length > 0 && !addressInList(yourAddress, list.addresses);
    if (lockedOut && force !== true) {
      return res.status(409).json({
        error: "Your own address is not on the list",
        code: "ADDRESS_LOCKOUT",
        yourAddress,
      });
    }
    try {
      const next = { scope, addresses: list.addresses } as const;
      await saveAllowedAddresses(next);
      const { userId } = req as AuthenticatedRequest;
      await logAudit({
        userId,
        username: await getAuditUsername(userId),
        action: "update_allowed_addresses",
        resourceType: "setting",
        resourceId: "allowed_addresses",
        details: JSON.stringify({ ...next, ...(lockedOut && { force }) }),
        ...getRequestMeta(req),
        success: true,
      });
      res.json(next);
      await closeRefusedSockets();
    } catch (error) {
      authLogger.error("Failed to save the allowed addresses", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to save the addresses" });
      }
    }
  });
}
