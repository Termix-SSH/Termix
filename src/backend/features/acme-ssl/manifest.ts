import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, setting keys, permission and URLs the ACME Certificates plugin had. */
export const manifest: PluginManifest = {
  id: "acme-ssl",
  name: "Automatic certificate",
  version: "1.2.1",
  description:
    "Gets the Termix HTTPS certificate from Let's Encrypt or any ACME provider and renews it for you.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/acme-ssl",
  video: "https://www.youtube.com/watch?v=30O4gMNtDsU",
  category: "Access & Security",
  icon: "Lock",
  features: [
    "Certificates from Let's Encrypt or any ACME directory",
    "HTTP check on port 80, or Cloudflare DNS when port 80 is closed",
    "Certificates for an IP address",
    "Renews when the certificate authority says, before the certificate ends",
    "Uses the new certificate without a restart",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "system:tls",
    "kv:own",
    "secrets:own",
    "network:outbound",
    "network:serve",
    "notify:send",
    "ui:surface",
  ],
  contributes: {
    permissions: [
      {
        name: "manage",
        titleKey: "permissions.manage.title",
        descriptionKey: "permissions.manage.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: {
      // Hidden: Settings, Security draws them as one form.
      admin: [
        {
          key: "autoRenew",
          type: "boolean",
          labelKey: "autoRenew",
          default: false,
          hidden: true,
        },
        {
          key: "domain",
          type: "string",
          labelKey: "domain",
          default: "",
          hidden: true,
        },
        {
          key: "email",
          type: "string",
          labelKey: "email",
          default: "",
          hidden: true,
        },
        {
          key: "provider",
          type: "select",
          labelKey: "provider",
          default: "letsencrypt",
          options: [
            { value: "letsencrypt", labelKey: "providers.letsencrypt" },
            { value: "letsencrypt-staging", labelKey: "providers.staging" },
            { value: "custom", labelKey: "providers.custom" },
          ],
          hidden: true,
        },
        {
          key: "directoryUrl",
          type: "string",
          labelKey: "directory",
          default: "",
          hidden: true,
        },
        {
          key: "challengeType",
          type: "select",
          labelKey: "check",
          default: "http-01",
          // An old "dns-plugin" value is still read, but can't be saved again.
          options: [
            { value: "http-01", labelKey: "checks.http" },
            { value: "dns-cloudflare", labelKey: "checks.cloudflare" },
          ],
          hidden: true,
        },
        {
          key: "cloudflareToken",
          type: "secret",
          labelKey: "token",
          hidden: true,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
