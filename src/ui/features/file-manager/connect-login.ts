import type { SSHHost } from "./host-types";

export interface QuickFilesLogin {
  protocol: string;
  username?: string;
  password?: string;
  fields?: Record<string, string>;
}

export interface ConnectConfig {
  hostId?: number;
  /** Names the host across a sync pair; hostId only names it locally. */
  syncId?: string | null;
  ip: string;
  port: number;
  username: string;
  password?: string;
  sshKey?: string;
  keyPassword?: string;
  authType?: string;
  credentialId?: number;
  userId?: string;
  forceKeyboardInteractive?: boolean;
  /** The password or key was typed at the login prompt. */
  userTypedLogin?: boolean;
  useSocks5?: boolean;
  socks5Host?: string;
  socks5Port?: number;
  socks5Username?: string;
  socks5Password?: string;
  socks5ProxyChain?: unknown;
  jumpHosts?: Array<{ hostId: number }>;
  /** The host's own choice; unset follows the desktop default. */
  connectionOrigin?: "local" | "remote" | null;
  /** A Quick Connect login for FTP, WebDAV or SMB; never saved. */
  quickLogin?: QuickFilesLogin;
}

/** Where a host is and how to sign in there, as `connectSSH` wants it. */
export function hostLogin(host: SSHHost): ConnectConfig {
  return {
    hostId: host.id,
    connectionOrigin: host.connectionOrigin,
    syncId: host.syncId ?? null,
    ip: host.ip,
    port: host.port,
    username: host.username,
    password: host.password,
    sshKey: host.key,
    keyPassword: host.keyPassword,
    authType: host.authType,
    credentialId: host.credentialId,
    userId: host.userId,
    forceKeyboardInteractive: host.forceKeyboardInteractive,
    jumpHosts: host.jumpHosts,
    useSocks5: host.useSocks5,
    socks5Host: host.socks5Host,
    socks5Port: host.socks5Port,
    socks5Username: host.socks5Username,
    socks5Password: host.socks5Password,
    socks5ProxyChain: host.socks5ProxyChain,
    quickLogin: host.quickConnectLogin,
  };
}
