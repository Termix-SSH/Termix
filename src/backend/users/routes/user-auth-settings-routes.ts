import type { RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { authLogger } from "../../logging/logger.js";
import { auditSettingChange, logAudit } from "../../audit/audit-logger.js";
import {
  HOST_KEY_TOFU_SETTING,
  hostKeyTrustOnFirstUse,
} from "../../hosts/host-key-policy.js";
import {
  CREDENTIAL_STORAGE_SETTING,
  credentialStorageAllowed,
} from "../../hosts/credential-storage.js";
import {
  createCurrentSettingsRepository,
  createCurrentUserAuthRepository,
} from "../../database/repositories/factory.js";
import { getPasswordLoginStatus } from "../../auth/core-auth.js";
import { holdIfNeeded, registerHoldKind } from "../../auth/admin-holds.js";
import { EXTERNAL_AUTO_PROVISION_KEY } from "../../auth/provisioning.js";
import { findCurrentUser, requireCurrentAdmin } from "../current-user.js";
import {
  isPasswordResetAllowed,
  isRegistrationAllowed,
} from "../auth-settings.js";

registerHoldKind("password_login_off", {
  apply: async (_payload, requesterId) => {
    await createCurrentSettingsRepository().set(
      "allow_password_login",
      "false",
    );
    await logAudit({
      userId: requesterId,
      username: (await findCurrentUser(requesterId))?.username ?? requesterId,
      action: "update_auth_setting",
      resourceType: "setting",
      resourceId: "allow_password_login",
      resourceName: "allow_password_login",
      details: JSON.stringify({ value: false, afterWait: true }),
      success: true,
    });
  },
});

/**
 * A PATCH handler that turns one server setting on or off, for admins. `field`
 * is the boolean in the body and the answer. `refuse` answers on its own and
 * returns true when the change can't happen now.
 */
function settingSwitch(
  key: string,
  field: string,
  what: string,
  refuse?: (
    req: AuthenticatedRequest,
    res: Response,
    on: boolean,
  ) => Promise<boolean>,
): RequestHandler {
  return async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    try {
      if (!(await requireCurrentAdmin(authReq.userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const on: unknown = req.body?.[field];
      if (typeof on !== "boolean") {
        return res.status(400).json({ error: `Invalid value for ${field}` });
      }
      if (await refuse?.(authReq, res, on)) return;
      await createCurrentSettingsRepository().set(key, on ? "true" : "false");
      await auditSettingChange(req, key, on);
      res.json({ [field]: on });
    } catch (err) {
      authLogger.error(`Failed to set ${what}`, err);
      res.status(500).json({ error: `Failed to set ${what}` });
    }
  };
}

async function refusePasswordLoginOff(
  req: AuthenticatedRequest,
  res: Response,
  on: boolean,
): Promise<boolean> {
  if (on) return false;
  if (
    (await createCurrentUserAuthRepository().countUsersWithSecondFactors()) > 0
  ) {
    res.status(409).json({
      error:
        "Cannot disable password login while 2FA is enabled for one or more users. Disable 2FA first.",
    });
    return true;
  }
  return !!(await holdIfNeeded(req, res, {
    kind: "password_login_off",
    payload: {},
    summary: "turn off password login",
    requesterId: req.userId,
  }));
}

/** Who may sign up and how people may sign in, for the whole server. */
export function registerUserAuthSettingsRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
) {
  /**
   * @openapi
   * /users/registration-allowed:
   *   get:
   *     summary: Get registration status
   *     description: Checks if user registration is currently allowed.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Registration status.
   *       500:
   *         description: Failed to get registration allowed status.
   */
  router.get("/registration-allowed", async (_req, res) => {
    try {
      res.json({ allowed: isRegistrationAllowed() });
    } catch (err) {
      authLogger.error("Failed to get registration allowed", err);
      res.status(500).json({ error: "Failed to get registration allowed" });
    }
  });

  /**
   * @openapi
   * /users/registration-allowed:
   *   patch:
   *     summary: Set registration status
   *     description: Enables or disables user registration.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               allowed:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Registration status updated.
   *       400:
   *         description: Invalid value for allowed.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to set registration allowed status.
   */
  router.patch(
    "/registration-allowed",
    authenticateJWT,
    settingSwitch("allow_registration", "allowed", "registration allowed"),
  );

  /**
   * @openapi
   * /users/external-auto-provision:
   *   get:
   *     summary: Get the external account auto-create setting
   *     description: Whether a new account is created the first time someone signs in through an external login (SSO, LDAP or any login plugin).
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Auto-create setting.
   */
  router.get("/external-auto-provision", async (_req, res) => {
    try {
      res.json({
        enabled: await createCurrentSettingsRepository().getBoolean(
          EXTERNAL_AUTO_PROVISION_KEY,
          false,
        ),
      });
    } catch (err) {
      authLogger.error("Failed to get external auto-provision setting", err);
      res
        .status(500)
        .json({ error: "Failed to get external auto-provision setting" });
    }
  });

  /**
   * @openapi
   * /users/external-auto-provision:
   *   patch:
   *     summary: Set the external account auto-create setting
   *     description: Enables or disables creating an account on first external sign-in.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Setting updated.
   *       400:
   *         description: Invalid value for enabled.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to save the setting.
   */
  router.patch(
    "/external-auto-provision",
    authenticateJWT,
    settingSwitch(
      EXTERNAL_AUTO_PROVISION_KEY,
      "enabled",
      "external auto-provision",
    ),
  );

  /**
   * @openapi
   * /users/second-factor-after-external-login:
   *   get:
   *     summary: Get the external-login second-factor setting
   *     description: Whether an enrolled second factor is asked for after an external login method (SSO, LDAP), in addition to password and other local logins.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: External-login second-factor setting.
   */
  router.get("/second-factor-after-external-login", async (_req, res) => {
    try {
      res.json({
        enabled: await createCurrentSettingsRepository().getBoolean(
          "second_factor_after_external_login",
          false,
        ),
      });
    } catch (err) {
      authLogger.error(
        "Failed to get second-factor-after-external-login setting",
        err,
      );
      res.status(500).json({
        error: "Failed to get second-factor-after-external-login setting",
      });
    }
  });

  /**
   * @openapi
   * /users/second-factor-after-external-login:
   *   patch:
   *     summary: Set the external-login second-factor setting
   *     description: Enables or disables asking for an enrolled second factor after an external login method (SSO, LDAP).
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: External-login second-factor setting updated.
   *       400:
   *         description: Invalid value for enabled.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to set second-factor-after-external-login setting.
   */
  router.patch(
    "/second-factor-after-external-login",
    authenticateJWT,
    settingSwitch(
      "second_factor_after_external_login",
      "enabled",
      "second-factor-after-external-login setting",
    ),
  );

  /**
   * @openapi
   * /users/credential-storage:
   *   get:
   *     summary: Get the credential storage setting
   *     description: Whether passwords and private keys can be saved on hosts and credentials on this server.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Credential storage setting.
   *       401:
   *         description: Not signed in.
   */
  router.get("/credential-storage", authenticateJWT, (_req, res) => {
    res.json({ enabled: credentialStorageAllowed() });
  });

  /**
   * @openapi
   * /users/credential-storage:
   *   patch:
   *     summary: Set the credential storage setting
   *     description: Turns saving passwords and private keys on or off for everyone. Logins already saved stay until they are removed.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Credential storage setting updated.
   *       400:
   *         description: Invalid value for enabled.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to set the credential storage setting.
   */
  router.patch(
    "/credential-storage",
    authenticateJWT,
    settingSwitch(
      CREDENTIAL_STORAGE_SETTING,
      "enabled",
      "the credential storage setting",
    ),
  );

  /**
   * @openapi
   * /users/host-key-policy:
   *   get:
   *     summary: Get the host key trust setting
   *     description: Whether connections with nobody to confirm a host key (plugins, schedules, the API) may trust and save a host's first key.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Host key trust setting.
   *       401:
   *         description: Not signed in.
   */
  router.get("/host-key-policy", authenticateJWT, (_req, res) => {
    res.json({ trustOnFirstUse: hostKeyTrustOnFirstUse() });
  });

  /**
   * @openapi
   * /users/host-key-policy:
   *   patch:
   *     summary: Set the host key trust setting
   *     description: When on, a host's first key is saved without a prompt when nobody can confirm it, and the event is audited. When off, such connections are refused until someone trusts the key from a terminal.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               trustOnFirstUse:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Host key trust setting updated.
   *       400:
   *         description: Invalid value for trustOnFirstUse.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to set the host key trust setting.
   */
  router.patch(
    "/host-key-policy",
    authenticateJWT,
    settingSwitch(
      HOST_KEY_TOFU_SETTING,
      "trustOnFirstUse",
      "the host key trust setting",
    ),
  );

  /**
   * @openapi
   * /users/password-login-allowed:
   *   get:
   *     summary: Get password login status
   *     description: Checks if password-based login is currently allowed.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Password login status.
   *       500:
   *         description: Failed to get password login allowed status.
   */
  router.get("/password-login-allowed", async (_req, res) => {
    try {
      const status = await getPasswordLoginStatus();
      res.json({ allowed: status.allowed, forced: status.forced });
    } catch (err) {
      authLogger.error("Failed to get password login allowed", err);
      res.status(500).json({ error: "Failed to get password login allowed" });
    }
  });

  /**
   * @openapi
   * /users/password-login-allowed:
   *   patch:
   *     summary: Set password login status
   *     description: Enables or disables password-based login.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               allowed:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Password login status updated.
   *       400:
   *         description: Invalid value for allowed.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to set password login allowed status.
   */
  router.patch(
    "/password-login-allowed",
    authenticateJWT,
    settingSwitch(
      "allow_password_login",
      "allowed",
      "password login allowed",
      refusePasswordLoginOff,
    ),
  );

  /**
   * @openapi
   * /users/password-reset-allowed:
   *   get:
   *     summary: Get password reset status
   *     description: Checks if password reset is currently allowed.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Password reset status.
   *       500:
   *         description: Failed to get password reset allowed status.
   */
  router.get("/password-reset-allowed", async (_req, res) => {
    try {
      res.json({ allowed: isPasswordResetAllowed() });
    } catch (err) {
      authLogger.error("Failed to get password reset allowed", err);
      res.status(500).json({ error: "Failed to get password reset allowed" });
    }
  });

  /**
   * @openapi
   * /users/password-reset-allowed:
   *   patch:
   *     summary: Set password reset status
   *     description: Enables or disables password reset.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               allowed:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Password reset status updated.
   *       400:
   *         description: Invalid value for allowed.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to set password reset allowed status.
   */
  router.patch(
    "/password-reset-allowed",
    authenticateJWT,
    settingSwitch("allow_password_reset", "allowed", "password reset allowed"),
  );
}
