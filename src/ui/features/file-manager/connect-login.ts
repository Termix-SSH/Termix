import type { connectSSH } from "./api/ssh-file-operations-api";
import type { SSHHost } from "./host-types";

type ConnectConfig = Parameters<typeof connectSSH>[1];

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
