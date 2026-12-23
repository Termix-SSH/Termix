import type { GuacamoleQuickHost } from "./GuacamoleApp";
import {
  PORT_KEY,
  hostRemoteOptions,
  type Protocol,
  type RemoteHostLogin,
} from "./host-remote";

/** The slice of a quick-connect host that GuacamoleApp mints a token from. */
export function quickConnectGuacHost(
  host: RemoteHostLogin,
  protocol?: Protocol,
): GuacamoleQuickHost {
  const options = hostRemoteOptions(host);
  const connectionType: Protocol =
    protocol ??
    (options.enableVnc
      ? "vnc"
      : options.enableArd
        ? "ard"
        : options.enableRustdesk
          ? "rustdesk"
          : options.enableTelnet
            ? "telnet"
            : "rdp");
  const login =
    host.quickConnectLogin?.protocol === connectionType
      ? host.quickConnectLogin
      : undefined;
  return {
    name: host.name ?? undefined,
    ip: host.ip ?? "",
    connectionType,
    domain: login?.fields?.domain,
    port: options[PORT_KEY[connectionType]],
    rdpAuthType: "direct",
    username: login?.username,
    password: login?.password,
    // Newer than the SDK types: Termix 26.11.3 carries it.
    credentialId: credentialIdOf(login),
    ...(connectionType === "rustdesk"
      ? { rustdeskFields: login?.fields ?? {} }
      : {}),
    ...(connectionType === "rdp"
      ? { gatewayFields: gatewayFieldsOf(login) }
      : {}),
    viewOnly: (login as { viewOnly?: unknown } | undefined)?.viewOnly === true,
  };
}

/** The RD Gateway typed under Advanced, or nothing when there is none. */
function gatewayFieldsOf(
  login: { fields?: Record<string, string> } | undefined,
): Record<string, string> {
  const fields = login?.fields ?? {};
  if (!fields["gateway-hostname"]?.trim()) return {};
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) => key.startsWith("gateway-") && value !== "",
    ),
  );
}

function credentialIdOf(login: unknown): number | undefined {
  const id = (login as { credentialId?: unknown } | undefined)?.credentialId;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0
    ? id
    : undefined;
}
