import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Single sign-on plugin had. */
export const manifest: PluginManifest = {
  id: "sso",
  name: "Single sign-on",
  version: "1.3.0",
  description:
    "Sign in with any OpenID Connect or SAML provider, GitHub or Google.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/sso",
  video: "https://www.youtube.com/watch?v=lUZn6xnRBx4",
  category: "Access & Security",
  icon: "KeyRound",
  features: [
    "Any OpenID Connect or SAML 2.0 provider, plus GitHub and Google",
    "More than one provider, each with its own login button",
    "Make members of an admin group Termix admins",
    "Limit sign in to certain users",
    "Back-channel logout",
  ],
  env: [
    {
      name: "OIDC_CLIENT_ID",
      description:
        "Client ID of an OIDC provider set from the environment. Needs the next four too.",
    },
    {
      name: "OIDC_CLIENT_SECRET",
      description: "Its client secret.",
      secret: true,
    },
    {
      name: "OIDC_ISSUER_URL",
      description: "Its issuer URL.",
    },
    {
      name: "OIDC_AUTHORIZATION_URL",
      description: "Its authorization endpoint.",
    },
    {
      name: "OIDC_TOKEN_URL",
      description: "Its token endpoint.",
    },
    {
      name: "OIDC_USERINFO_URL",
      description: "Its userinfo endpoint, if it is not the usual one.",
    },
    {
      name: "OIDC_IDENTIFIER_PATH",
      description: "Claim that identifies a user.",
      default: "sub",
    },
    {
      name: "OIDC_NAME_PATH",
      description: "Claim used as the Termix username.",
      default: "preferred_username",
    },
    {
      name: "OIDC_SCOPES",
      description: "Scopes to ask for.",
      default: "openid email profile",
    },
    {
      name: "OIDC_ALLOWED_USERS",
      description:
        "Emails allowed to sign in, comma separated. Empty allows everyone.",
    },
    {
      name: "OIDC_ADMIN_GROUP",
      description: "Members of this group are admins.",
    },
    {
      name: "OIDC_GROUP_CLAIM",
      description: "Claim with the groups, if not groups, roles or group.",
    },
    {
      name: "OIDC_ROLE_MAP",
      description:
        "Groups to Termix roles as group:role pairs, comma separated. Works for every OIDC provider, not just this one.",
    },
    {
      name: "OIDC_SIGN_OUT_AT_PROVIDER",
      description:
        "true also signs people out of the provider above when they sign out of Termix.",
      default: "false",
    },
    {
      name: "OIDC_END_SESSION_URL",
      description:
        "The provider's sign out page, if it is not in its discovery document.",
    },
    {
      name: "OIDC_ENV_OVERRIDE",
      description:
        "true makes the provider above the only one, even when providers are set up in the app.",
      default: "false",
    },
    {
      name: "OIDC_LEGACY_CALLBACK",
      description:
        "false makes the provider above send the new redirect URI, /plugin-api/sso/callback, instead of the 2.8 one, /users/oidc/callback.",
      default: "true",
    },
    {
      name: "OIDC_SILENT_LOGIN_DEFAULT",
      description:
        "true or false. Sends visitors straight to SSO, and locks the setting.",
    },
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.8.0",
  },
  capabilities: [
    "db:own",
    "kv:own",
    "secrets:own",
    "network:serve",
    "auth:provide",
    "ui:surface",
    "network:outbound",
  ],
  contributes: {
    auth: {
      loginMethods: ["oidc"],
    },
    permissions: [
      {
        name: "manage",
        titleKey: "permissions.manage.title",
        descriptionKey: "permissions.manage.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: {
      admin: [
        {
          key: "enabled",
          type: "boolean",
          labelKey: "settings.enabled.label",
          descriptionKey: "settings.enabled.description",
          default: true,
          permission: "manage",
        },
        {
          key: "providers",
          type: "custom",
          component: "providers",
          labelKey: "settings.providers.label",
          descriptionKey: "settings.providers.description",
          permission: "manage",
        },
        {
          key: "silentLoginDefault",
          type: "boolean",
          labelKey: "settings.silentLoginDefault.label",
          descriptionKey: "settings.silentLoginDefault.description",
          default: false,
          permission: "manage",
        },
        {
          key: "allowSelfLink",
          type: "boolean",
          labelKey: "settings.allowSelfLink.label",
          descriptionKey: "settings.allowSelfLink.description",
          default: true,
          permission: "manage",
        },
      ],
    },
    http: {
      legacyRedirects: [
        {
          from: "/users/oidc-config",
          to: "/config",
        },
        {
          from: "/users/oidc/callback",
          to: "/callback",
          status: 308,
        },
        {
          from: "/users/oidc/backchannel-logout",
          to: "/backchannel-logout",
          status: 308,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
