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
    ...(connectionType === "rdp" ? { rdpFields: rdpFieldsOf(login) } : {}),
    viewOnly: (login as { viewOnly?: unknown } | undefined)?.viewOnly === true,
  };
}

/** What an opened .rdp file or rdp link can set besides its gateway. */
const REQUEST_FIELDS = new Set([
  "disable-copy",
  "disable-paste",
  "enable-drive",
  "enable-printing",
  "load-balance-info",
  "remote-app",
  "remote-app-args",
  "initial-program",
]);

/** The RD Gateway typed under Advanced, and what an opened file set. */
function rdpFieldsOf(
  login: { fields?: Record<string, string> } | undefined,
): Record<string, string> {
  const fields = login?.fields ?? {};
  const hasGateway = !!fields["gateway-hostname"]?.trim();
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) =>
        value !== "" &&
        (REQUEST_FIELDS.has(key) || (hasGateway && key.startsWith("gateway-"))),
    ),
  );
}

function credentialIdOf(login: unknown): number | undefined {
  const id = (login as { credentialId?: unknown } | undefined)?.credentialId;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0
    ? id
    : undefined;
}
