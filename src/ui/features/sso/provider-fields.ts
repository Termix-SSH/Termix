import type { SsoProvider, SsoProviderType } from "./sso-api";

export type Fields = {
  client_id: string;
  client_secret: string;
  issuer_url: string;
  authorization_url: string;
  token_url: string;
  userinfo_url: string;
  identifier_path: string;
  name_path: string;
  scopes: string;
  allowed_users: string;
  admin_group: string;
  group_claim: string;
  role_map: string;
  ca_cert: string;
  sign_out_at_provider: string;
  end_session_url: string;
  saml_entry_point: string;
  saml_idp_cert: string;
  saml_idp_issuer: string;
  saml_sp_entity_id: string;
  saml_nameid_format: string;
  saml_identifier_attr: string;
  saml_email_attr: string;
  saml_name_attr: string;
  saml_groups_attr: string;
  saml_want_response_signed: string;
  saml_sp_private_key: string;
  saml_sp_cert: string;
};

const EMPTY_FIELDS: Fields = {
  client_id: "",
  client_secret: "",
  issuer_url: "",
  authorization_url: "",
  token_url: "",
  userinfo_url: "",
  identifier_path: "sub",
  name_path: "preferred_username",
  scopes: "openid email profile",
  allowed_users: "",
  admin_group: "",
  group_claim: "",
  role_map: "",
  ca_cert: "",
  sign_out_at_provider: "",
  end_session_url: "",
  saml_entry_point: "",
  saml_idp_cert: "",
  saml_idp_issuer: "",
  saml_sp_entity_id: "",
  saml_nameid_format: "",
  saml_identifier_attr: "",
  saml_email_attr: "",
  saml_name_attr: "",
  saml_groups_attr: "",
  saml_want_response_signed: "",
  saml_sp_private_key: "",
  saml_sp_cert: "",
};

const SECRET_FIELDS: Array<keyof Fields> = [
  "client_secret",
  "saml_sp_private_key",
];
const CLIENT_FIELDS: Array<keyof Fields> = ["client_id", "client_secret"];

/** The ACS URL sits next to the OIDC callback. */
export function acsUrlFrom(redirectUri: string): string {
  return redirectUri.replace(/\/callback$/, "/saml/acs");
}

const OIDC_ONLY_FIELDS: Array<keyof Fields> = [
  "issuer_url",
  "authorization_url",
  "token_url",
  "userinfo_url",
  "identifier_path",
  "name_path",
  "scopes",
  "group_claim",
  "sign_out_at_provider",
  "end_session_url",
];

export function fieldsOf(provider: SsoProvider | null): Fields {
  const next = { ...EMPTY_FIELDS };
  for (const key of Object.keys(next) as Array<keyof Fields>) {
    const value = provider?.config[key];
    if (typeof value === "string") next[key] = value;
  }
  next.client_secret = "";
  next.saml_sp_private_key = "";
  return next;
}

/** GitHub and Google tell nothing about groups. */
export function hasGroups(type: SsoProviderType): boolean {
  return type === "oidc" || type === "saml";
}

const REQUIRED: Record<SsoProviderType, Array<keyof Fields>> = {
  oidc: [
    "client_id",
    "client_secret",
    "issuer_url",
    "authorization_url",
    "token_url",
    "identifier_path",
    "name_path",
    "scopes",
  ],
  github: ["client_id", "client_secret"],
  google: ["client_id", "client_secret"],
  saml: ["saml_entry_point", "saml_idp_cert"],
};

/** The fields this type can't be saved without. A stored secret may stay. */
export function requiredFields(
  type: SsoProviderType,
  provider: SsoProvider | null,
): Set<keyof Fields> {
  return new Set(
    REQUIRED[type].filter(
      (key) => key !== "client_secret" || !provider?.hasClientSecret,
    ),
  );
}

/**
 * What the server gets. Empty fields are sent so a cleared value is cleared
 * there, but an empty secret is left out to keep the stored one. GitHub and
 * Google get their own endpoints and scopes, so the OIDC fields stay blank.
 */
export function configFrom(
  fields: Fields,
  type: SsoProviderType,
): Record<string, string> {
  const isSaml = type === "saml";
  const unused = (key: keyof Fields) =>
    (type !== "oidc" && OIDC_ONLY_FIELDS.includes(key)) ||
    (!hasGroups(type) && key === "role_map") ||
    (isSaml ? CLIENT_FIELDS.includes(key) : key.startsWith("saml_"));
  const config: Record<string, string> = {};
  for (const key of Object.keys(fields) as Array<keyof Fields>) {
    const value = fields[key].trim();
    if (SECRET_FIELDS.includes(key) && !value) continue;
    config[key] = unused(key) ? "" : value;
  }
  return config;
}
