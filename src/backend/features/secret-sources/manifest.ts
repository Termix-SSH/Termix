import type { PluginManifest } from "../../plugins/manifest.js";

/** The Secret Sources plugin's id, so its table, secrets and settings carry over. */
export const manifest: PluginManifest = {
  id: "secret-sources",
  name: "Secret Sources",
  version: "1.2.0",
  description:
    "Pull host passwords and keys from 1Password, Bitwarden, KeePass, HashiCorp Vault, Infisical, AWS, Azure or Google Cloud when you connect instead of storing them in Termix.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/secret-sources",
  video: "https://www.youtube.com/watch?v=HBrwZrZMvbc",
  category: "Access & Security",
  icon: "KeyRound",
  features: [
    "Works with 1Password, Bitwarden, Vaultwarden, HashiCorp Vault, OpenBao, Infisical, KeePass, AWS, Azure and Google Cloud",
    "Use references like op://vault/item/field or vault://secret/app#password in a host's password or key fields",
    "Secrets are fetched each time you connect and never stored in Termix",
    "Bitwarden and Vaultwarden users can each unlock their own vault with SSO, email or an API key",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "db:own",
    "secrets:own",
    "kv:own",
    "network:outbound",
    "network:serve",
    "auth:provide",
    "ui:surface",
    "users:impersonate",
  ],
  contributes: {
    tabs: [
      {
        id: "vault-unlock",
        titleKey: "unlock.title",
        icon: "LockOpen",
        openFrom: ["palette"],
      },
    ],
    auth: {
      secretSchemes: [
        "op",
        "infisical",
        "bws",
        "vault",
        "bw",
        "kdbx",
        "aws-sm",
        "azkv",
        "gcpsm",
      ],
    },
    settings: {
      admin: [
        {
          key: "privateEndpoints",
          type: "textarea",
          labelKey: "settings.admin.privateEndpoints.label",
          descriptionKey: "settings.admin.privateEndpoints.description",
          default: "localhost\n127.0.0.1\n::1\nhost.docker.internal",
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
