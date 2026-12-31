import express from "express";
import { AuthManager } from "../../auth/auth-manager.js";
import { isTrustedProxyAuthEnabled } from "../../auth/trusted-proxy-auth.js";
import { registerLocalLoginRoutes } from "../../auth/routes/local-login-routes.js";
import { registerAdminHoldRoutes } from "../../auth/routes/admin-hold-routes.js";
import { registerAuthRoutes } from "../../auth/routes/auth-routes.js";
import { registerAuthCompatRoutes } from "../../auth/routes/auth-compat-routes.js";
import { registerStepUpRoutes } from "../../auth/routes/step-up-routes.js";
import { registerBrandingRoutes } from "../../preferences/branding-routes.js";
import { registerTlsRoutes } from "../../tls/tls-routes.js";
import { registerUserProfileRoutes } from "./user-profile-routes.js";
import { registerSignInMessageRoutes } from "./sign-in-message-routes.js";
import { registerPasswordRulesRoutes } from "./password-rules-routes.js";
import { registerUserAuthSettingsRoutes } from "./user-auth-settings-routes.js";
import {
  registerChangePasswordRoute,
  registerDeleteUserRoute,
} from "./user-account-routes.js";
import { registerAllowedAddressRoutes } from "./allowed-address-routes.js";
import { registerUserApiKeyRoutes } from "./user-api-key-routes.js";
import { registerUserSettingsRoutes } from "./user-settings-routes.js";
import { registerUserSessionRoutes } from "./user-session-routes.js";
import { registerUserSocketTicketRoutes } from "./user-socket-ticket-routes.js";
import { registerUserExternalAccountRoutes } from "./user-external-account-routes.js";
import { registerUserPasswordResetRoutes } from "./user-password-reset-routes.js";
import { registerUserAdminRoutes } from "./user-admin-routes.js";
import { registerUserLifecycleRoutes } from "./user-lifecycle-routes.js";
import { registerUserDeleteAccountRoutes } from "./user-delete-account-routes.js";
import { registerUserDataAccessRoutes } from "./user-data-access-routes.js";
import { registerUserPictureRoutes } from "./user-picture-routes.js";

const authManager = AuthManager.getInstance();

const router = express.Router();

router.use((req, res, next) => {
  if (isTrustedProxyAuthEnabled() && req.path.startsWith("/oidc")) {
    return res.status(409).json({
      error: "OIDC is disabled while trusted proxy authentication is enabled",
    });
  }
  next();
});

const authenticateJWT = authManager.createAuthMiddleware();
const requireAdmin = authManager.createAdminMiddleware();

registerLocalLoginRoutes(router, authenticateJWT);
registerUserProfileRoutes(router, { authenticateJWT, requireAdmin });
registerUserAuthSettingsRoutes(router, authenticateJWT);
registerPasswordRulesRoutes(router, authenticateJWT);
registerSignInMessageRoutes(router, authenticateJWT);

registerUserDeleteAccountRoutes(router, authenticateJWT);

registerUserPasswordResetRoutes(router, { authManager });

registerChangePasswordRoute(router, authenticateJWT);

registerUserAdminRoutes(router, authenticateJWT);
registerUserLifecycleRoutes(router, authenticateJWT);

registerDeleteUserRoute(router, authenticateJWT);

registerUserDataAccessRoutes(router, {
  authenticateJWT,
  authManager,
});

registerAdminHoldRoutes(router, authenticateJWT);

registerUserSessionRoutes(router, {
  authenticateJWT,
  authManager,
});

registerUserExternalAccountRoutes(router, authenticateJWT);

registerUserSettingsRoutes(router, authenticateJWT);
registerUserPictureRoutes(router, authenticateJWT);
registerUserSocketTicketRoutes(router, { authenticateJWT, authManager });
registerTlsRoutes(router, authenticateJWT);

registerAllowedAddressRoutes(router, requireAdmin);
registerUserApiKeyRoutes(router, requireAdmin, authenticateJWT);
registerBrandingRoutes(router);

registerAuthRoutes(router);
registerStepUpRoutes(router, authenticateJWT);
registerAuthCompatRoutes(router);

export default router;
