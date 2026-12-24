// The app's API client and every area's calls, under the old import path.

export { isElectron } from "@/lib/electron";
export type {
  AccessRecord,
  AuthResponse,
  LinkedAccountInfo,
  Role,
  SSHHostWithStatus,
  ServerStatus,
  UserInfo,
  UserRole,
} from "@/api/types";
export {
  TRUST_TOKEN_KEY,
  appReadyPromise,
  authApi,
  createRemoteOriginApiInstance,
  getBackendUrl,
  getCookie,
  getRemoteCoreApi,
  handleApiError,
  hostApi,
  isLoginRequestUrl,
  markUserAuthenticated,
  rbacApi,
  setCookie,
  sshHostApi,
} from "@/api/client";
export {
  adminCreateUser,
  changePassword,
  completePasswordReset,
  getCurrentToken,
  getPasswordLoginAllowed,
  getPasswordRules,
  getRegistrationAllowed,
  getSetupRequired,
  getUserInfo,
  initiatePasswordReset,
  loginUser,
  logoutUser,
  registerUser,
  requestDesktopAutoSession,
  requestTrustedProxyLogin,
  verifyPasswordResetCode,
} from "@/api/auth-api";

export {
  getSSHHosts,
  createSSHHost,
  updateSSHHost,
  bulkUpdateSSHHosts,
  reorderSSHHosts,
  getFolderDeviceAuth,
  getHostDeviceAuth,
  getHostPolicy,
  setFolderDeviceAuth,
  setHostDeviceAuth,
  type DeviceLogin,
  type HostPolicy,
  deleteSSHHost,
} from "@/api/ssh-host-management-api";
export {
  getAllServerStatuses,
  hostStatusChecksOff,
} from "@/api/host-status-api";
export {
  getHostSidebarPreferences,
  saveHostSidebarPreferences,
} from "@/api/host-sidebar-preferences-api";
export {
  getCredentialSidebarPreferences,
  saveCredentialSidebarPreferences,
} from "@/api/credential-sidebar-preferences-api";
export { getUiPreferences, saveUiPreferences } from "@/api/ui-preferences-api";
export {
  getLogLevel,
  updateLogLevel,
  getSessionTimeout,
  updateSessionTimeout,
  getHttpsSettings,
  updateHttpsSettings,
} from "@/api/settings-api";
export {
  getUserList,
  getSessions,
  revokeSession,
  revokeAllUserSessions,
  createApiKey,
  getApiKeys,
  deleteApiKey,
  makeUserAdmin,
  removeAdminStatus,
  deleteUser,
  deleteAccount,
  updateRegistrationAllowed,
  getExternalAutoProvision,
  updateExternalAutoProvision,
  getCredentialStorage,
  getSecondFactorAfterExternalLogin,
  updateCredentialStorage,
  updateSecondFactorAfterExternalLogin,
  updatePasswordLoginAllowed,
  getPasswordResetAllowed,
  updatePasswordResetAllowed,
  updatePasswordRules,
  adminResetUserPassword,
  adminExportUserData,
  type ApiKey,
  type CreatedApiKey,
  isAdminHoldTicket,
} from "@/api/user-management-api";
export { checkUserInvite, acceptUserInvite } from "@/api/user-lifecycle-api";
export {
  adminGetUserHosts,
  adminCreateUserHost,
  adminUpdateUserHost,
  adminDeleteUserHost,
  adminGetHostPassword,
  adminGetUserCredentials,
  adminCreateUserCredential,
  adminUpdateUserCredential,
  adminDeleteUserCredential,
} from "@/api/admin-user-data-api";
export { releaseUrlFrom } from "@/api/system-status-api";
export {
  getCredentialDetails,
  createCredential,
  updateCredential,
  duplicateCredential,
  deleteCredential,
  getHostPassword,
  renameFolder,
  getSSHFolders,
  updateFolderMetadata,
  reorderFolders,
  deleteAllHostsInFolder,
  renameCredentialFolder,
  reorderCredentials,
} from "@/api/credentials-api";
export { resetRecentActivity } from "@/api/dashboard-api";
export {
  linkExternalToPasswordAccount,
  unlinkExternalFromPasswordAccount,
} from "@/api/external-account-api";
export {
  createRole,
  updateRole,
  deleteRole,
  getUserRoles,
  assignRoleToUser,
  removeRoleFromUser,
  shareHost,
  shareFolder,
  updateHostAccess,
  getHostAccess,
  revokeHostAccess,
  getHostAuthOverride,
  setHostAuthOverride,
  getFolderAuthOverride,
  setFolderAuthOverride,
  getPermissionsCatalog,
} from "@/api/rbac-api";
export type { PermissionCatalogEntry } from "@/api/rbac-api";
export {
  getOpenTabs,
  deleteOpenTab,
  patchOpenTab,
  addOpenTab,
  getActiveSessions,
  getUserPreferences,
  saveUserPreferences,
  type OpenTabRecord,
  type ActiveSessionInfo,
  type UserPreferences,
} from "@/api/open-tabs-api";
