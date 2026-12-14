import type { SSHHost } from "@/types/index";

export interface Role {
  id: number;
  name: string;
  displayName: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[] | string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserRole {
  userId: string;
  roleId: number;
  roleName: string;
  roleDisplayName: string;
  grantedBy: string;
  grantedByUsername: string;
  grantedAt: string;
}

export interface AccessRecord {
  id: number;
  targetType: "user" | "role";
  userId: string | null;
  roleId: number | null;
  username: string | null;
  roleName: string | null;
  roleDisplayName: string | null;
  grantedBy: string;
  grantedByUsername: string;
  permissionLevel: "connect" | "view" | "edit" | "manage";
  expiresAt: string | null;
  createdAt: string;
}

export type ServerStatus = {
  reason?: "host_key_changed";
  status: "online" | "offline";
  lastChecked: string;
};

export type SSHHostWithStatus = SSHHost & {
  status: "online" | "offline" | "unknown";
};

export interface AuthResponse {
  success?: boolean;
  is_admin?: boolean;
  username?: string;
  userId?: string;
  is_external?: boolean;
  totp_enabled?: boolean;
  requires_totp?: boolean;
  temp_token?: string;
  rememberMe?: boolean;
  token?: string;
  /** One-time code for the mobile app, when it asked for this login. */
  app_code?: string;
}

export interface UserInfo {
  /** Any second factor, kept under its 2.8 name for older clients. */
  totp_enabled: boolean;
  /** Admin user list only. */
  second_factor_enabled?: boolean;
  userId: string;
  username: string;
  is_admin: boolean;
  /** Signs in through an external login such as SSO or LDAP. */
  is_external?: boolean;
  is_dual_auth?: boolean;
  password_hash?: string;
  data_unlocked?: boolean;
  display_name?: string | null;
  disabled?: boolean;
  /** Admin user list only, from here down. */
  email?: string | null;
  disabled_at?: string | null;
  /** "admin" or "pending_approval". */
  disabled_reason?: string | null;
  last_login_at?: string | null;
  registered_at?: string;
  /** On a desktop linked to a server, the account it is signed in to there. */
  linked?: LinkedAccountInfo | null;
  /** "second-factor-setup" while a login rule wants a second factor set up. */
  restriction?: string | null;
}

export interface LinkedAccountInfo {
  serverUrl: string;
  serverName: string | null;
  username: string | null;
  isAdmin: boolean;
  roles: string[];
  permissions: string[];
  status: string;
}

export type ElectronApi = {
  isElectron?: boolean;
  getSetting?: (key: string) => Promise<string | null | undefined>;
  setSetting?: (key: string, value: string) => Promise<void>;
};

export type ElectronWindow = Window &
  typeof globalThis & {
    IS_ELECTRON?: boolean;
    electronAPI?: ElectronApi;
    ReactNativeWebView?: unknown;
  };
