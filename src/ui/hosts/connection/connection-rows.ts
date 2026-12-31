import { weakness, type AlgorithmKind, type Weakness } from "@/lib/ssh-weak";
import type {
  ConnectionDetails,
  ConnectionHop,
  DirectionPair,
} from "@/types/connection-details";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface ConnectionRow {
  key: string;
  label: string;
  value: string;
  /** Why the value is weak, in words. */
  warning?: string;
  mono?: boolean;
  /** Read in full, so it takes a second line when it has to. */
  wrap?: boolean;
}

const WEAK_KEYS: Record<Weakness, string> = {
  sha1: "connectionDetails.weak.sha1",
  md5: "connectionDetails.weak.md5",
  cbc: "connectionDetails.weak.cbc",
  oldCipher: "connectionDetails.weak.oldCipher",
  smallTag: "connectionDetails.weak.smallTag",
  dss: "connectionDetails.weak.dss",
};

const LOGIN_KEYS: Record<string, string> = {
  password: "connectionDetails.login.password",
  publickey: "connectionDetails.login.publickey",
  certificate: "connectionDetails.login.certificate",
  agent: "connectionDetails.login.agent",
  "keyboard-interactive": "connectionDetails.login.keyboard",
  hostbased: "connectionDetails.login.hostbased",
  none: "connectionDetails.login.none",
};

/** One value, or both when the two directions differ. */
function both({ toServer, toClient }: DirectionPair): string {
  return toServer === toClient ? toServer : `${toServer} / ${toClient}`;
}

function warningFor(
  t: Translate,
  kind: AlgorithmKind,
  names: string[],
): string | undefined {
  const found = names
    .map((name) => weakness(kind, name))
    .find((reason) => reason !== null);
  return found ? t(WEAK_KEYS[found]) : undefined;
}

function loginText(t: Translate, methods: string[]): string {
  return methods
    .map((method) => (LOGIN_KEYS[method] ? t(LOGIN_KEYS[method]) : method))
    .join(", ");
}

function hopText(t: Translate, hop: ConnectionHop): string {
  if (hop.kind === "provided") return t("connectionDetails.provided");
  if (!hop.address) return t("hostsPage.hiddenJump");
  const host = hop.address.includes(":") ? `[${hop.address}]` : hop.address;
  const address = hop.port ? `${host}:${hop.port}` : host;
  if (hop.kind === "proxy") return t("connectionDetails.proxy", { address });
  const login = loginText(t, hop.login);
  const name = hop.name && hop.name !== hop.address ? `${hop.name}, ` : "";
  return [`${name}${address}`, login].filter(Boolean).join(" | ");
}

export function connectionRows(
  t: Translate,
  details: ConnectionDetails,
): ConnectionRow[] {
  const { keyExchange, hostKeyAlgorithm, cipher, mac, compression } = details;
  const macNames = [mac.toServer, mac.toClient].filter(Boolean);
  const compressed = [compression.toServer, compression.toClient].some(
    (name) => name && name !== "none",
  );
  const rows: ConnectionRow[] = [
    {
      key: "server",
      label: t("connectionDetails.server"),
      value: details.serverVersion.replace(/^SSH-[\d.]+-/, ""),
      wrap: true,
    },
    {
      key: "kex",
      label: t("connectionDetails.keyExchange"),
      value: keyExchange,
      warning: warningFor(t, "kex", [keyExchange]),
      mono: true,
    },
    {
      key: "cipher",
      label: t("connectionDetails.cipher"),
      value: both(cipher),
      warning: warningFor(t, "cipher", [cipher.toServer, cipher.toClient]),
      mono: true,
    },
    {
      key: "mac",
      label: t("connectionDetails.mac"),
      value: macNames.length ? both(mac) : t("connectionDetails.macInCipher"),
      warning: warningFor(t, "mac", macNames),
      mono: macNames.length > 0,
    },
    {
      key: "hostKey",
      label: t("connectionDetails.hostKey"),
      value: hostKeyAlgorithm,
      warning: warningFor(t, "hostKey", [hostKeyAlgorithm]),
      mono: true,
    },
    {
      key: "fingerprint",
      label: t("connectionDetails.fingerprint"),
      value: details.hostKeyFingerprint,
      mono: true,
      wrap: true,
    },
    {
      key: "compression",
      label: t("connectionDetails.compression"),
      value: compressed ? both(compression) : t("connectionDetails.off"),
    },
    {
      key: "login",
      label: t("connectionDetails.signedInWith"),
      value: loginText(t, details.login),
    },
  ];
  if (details.path.length === 0) {
    rows.push({
      key: "path",
      label: t("connectionDetails.route"),
      value: t("connectionDetails.direct"),
    });
  }
  details.path.forEach((hop, index) =>
    rows.push({
      key: `hop-${index}`,
      label: t("connectionDetails.hop", { number: index + 1 }),
      value: hopText(t, hop),
      wrap: true,
    }),
  );
  return rows.filter((row) => row.value);
}
