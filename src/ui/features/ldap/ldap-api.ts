import { createPluginApi } from "@/lib/plugin-transport";

/** What a directory's settings hold, minus the bind password. */
export interface DirectoryConfig {
  host: string;
  port: number;
  useTLS: boolean;
  startTLS?: boolean;
  tlsCaCert?: string;
  tlsSkipVerify?: boolean;
  bindDN: string;
  userSearchBase: string;
  userSearchFilter: string;
  usernameAttribute: string;
  groupSearchBase?: string;
  groupFilter?: string;
  adminGroup?: string;
  defaultRoles?: string;
  roleMap?: string;
  allowedUsers?: string;
}

export interface Directory {
  id: number;
  name: string;
  enabled: boolean;
  config: DirectoryConfig;
  hasBindPassword: boolean;
}

export interface DirectoryInput {
  name?: string;
  enabled?: boolean;
  config?: DirectoryConfig & { bindPassword?: string };
}

export type TestStage = "connect" | "tls" | "bind" | "search";
export type DirectoryTestResult =
  { ok: true } | { ok: false; stage: TestStage; error: string };

/** The two presets a new directory starts from. */
export type DirectoryKind = "ad" | "ldap";

export const DIRECTORY_LABELS: Record<DirectoryKind, string> = {
  ad: "Active Directory",
  ldap: "LDAP",
};

export function isDirectoryKind(value: string): value is DirectoryKind {
  return Object.hasOwn(DIRECTORY_LABELS, value);
}

/** Active Directory is told by the login names only it has. */
export function directoryKind(config: DirectoryConfig): DirectoryKind {
  return /samaccountname|userprincipalname/i.test(config.userSearchFilter ?? "")
    ? "ad"
    : "ldap";
}

export function directoryUrl(config: DirectoryConfig): string {
  if (config.host.includes("://")) return config.host;
  const host = config.host.includes(":") ? `[${config.host}]` : config.host;
  return `${config.useTLS ? "ldaps" : "ldap"}://${host}:${config.port}`;
}

/** The answer of a connection test, with the part that failed. */
export function testMessage(
  result: DirectoryTestResult,
  t: (key: string) => string,
): string {
  return "stage" in result
    ? `${t(`test.${result.stage}`)}: ${result.error}`
    : t("test.passed");
}

const api = () => createPluginApi("ldap");

/** Paths are relative to /plugin-api/ldap/. */
export const ldapApi = {
  async list() {
    return (await api().get<{ providers: Directory[] }>("/providers")).data
      .providers;
  },
  async create(input: DirectoryInput) {
    await api().post("/providers", input);
  },
  async update(id: number, input: DirectoryInput) {
    await api().put(`/providers/${id}`, input);
  },
  async remove(id: number) {
    await api().delete(`/providers/${id}`);
  },
  /** A saved directory, new settings, or a saved one with changes on top. */
  async test(target: { id?: number; config?: DirectoryInput["config"] }) {
    return (await api().post<DirectoryTestResult>("/providers/test", target))
      .data;
  },
  /** The directories the signed in user signs in with. */
  async links() {
    return (
      await api().get<{ providers: { id: string; label: string }[] }>("/links")
    ).data.providers;
  },
};
