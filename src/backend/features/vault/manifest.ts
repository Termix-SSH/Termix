import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * The SSH Certificate Signer plugin's id, now one "ssh-cert" auth type for
 * Vault, OpenBao and step-ca profiles. "vault" and "stepca" stay as hidden
 * aliases so hosts and clients that still send them connect.
 */
export const manifest: PluginManifest = {
  id: "vault",
  name: "SSH Certificates",
  version: "1.2.0",
  description:
    "Connect to hosts with short-lived SSH certificates from HashiCorp Vault, OpenBao or step-ca.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/vault",
  video: "https://www.youtube.com/watch?v=WtexwWc958U",
  category: "Access & Security",
  icon: "KeyRound",
  features: [
    "Works with HashiCorp Vault, OpenBao and smallstep step-ca",
    "Adds the SSH certificate auth type to hosts",
    "Sign in with OIDC when you connect",
    "Never stores a token or long-lived key",
    "Reusable certificate profiles you can share with everyone",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "db:own",
    "secrets:own",
    "network:outbound",
    "network:serve",
    "auth:provide",
    "ui:surface",
    "kv:own",
  ],
  sandbox: {
    registry: ["vault.hostSettingsSync", "vault.hostImportNormalizer"],
  },
  contributes: {
    auth: {
      sshAuthTypes: ["ssh-cert", "vault", "stepca"],
    },
    permissions: [
      {
        name: "use",
        titleKey: "permissions.use.title",
        descriptionKey: "permissions.use.description",
        defaultRoles: ["admin", "user"],
      },
      {
        name: "share",
        titleKey: "permissions.share.title",
        descriptionKey: "permissions.share.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: {
      admin: [
        {
          key: "redirectUri",
          type: "custom",
          component: "redirectUri",
          labelKey: "settings.redirectUri.vaultLabel",
          descriptionKey: "settings.redirectUri.vaultHint",
        },
        {
          key: "privateHosts",
          type: "textarea",
          labelKey: "settings.privateHosts.label",
          descriptionKey: "settings.privateHosts.description",
          default: "",
        },
      ],
      host: {
        fields: [
          {
            key: "profileId",
            type: "number",
            labelKey: "settings.host.profileId.label",
            hidden: true,
            ownerOnly: true,
            defaultLevels: ["user", "folder"],
          },
        ],
      },
    },
    syncEntities: ["vaultProfiles"],
    uses: ["terminal.overlay"],
  },
  platforms: ["linux", "win32", "darwin"],
};
