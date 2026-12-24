import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and permissions the Cloud Providers plugin had. */
export const manifest: PluginManifest = {
  id: "cloud-providers",
  name: "Cloud Providers",
  version: "1.3.0",
  description:
    "Import hosts from AWS, Azure, Google Cloud, DigitalOcean, Hetzner and other clouds, and keep them in sync.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/cloud-providers",
  video: "https://www.youtube.com/watch?v=sePFRowdO8c",
  category: "Infrastructure",
  icon: "Cloud",
  features: [
    "Works with AWS EC2 and Lightsail, Azure, Google Cloud, DigitalOcean, Hetzner, Linode, Vultr, Oracle Cloud, Scaleway and UpCloud",
    "Pick machines to import, or keep a whole account in sync",
    "Follows IP and name changes and can tag or delete hosts that are gone",
    "Cloud keys are stored encrypted and never shown again",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "db:own",
    "secrets:own",
    "network:outbound",
    "hosts:read",
    "hosts:write",
    "credentials:use",
    "users:impersonate",
  ],
  contributes: {
    permissions: [
      {
        // Kept for the roles of 26.12. Sources are private to their owner.
        name: "view",
        titleKey: "permissions.view.title",
        descriptionKey: "permissions.view.description",
        defaultRoles: ["admin", "user"],
      },
      {
        name: "manage",
        titleKey: "permissions.manage.title",
        descriptionKey: "permissions.manage.description",
        defaultRoles: ["admin", "user"],
      },
    ],
  },
};
