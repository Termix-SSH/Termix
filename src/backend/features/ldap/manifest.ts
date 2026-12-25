import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the LDAP plugin had. */
export const manifest: PluginManifest = {
  id: "ldap",
  name: "LDAP",
  version: "1.1.0",
  description:
    "Sign in with your LDAP or Active Directory username and password.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/ldap",
  video: "https://www.youtube.com/watch?v=YHOL3xkwOLA",
  category: "Access & Security",
  icon: "Server",
  features: [
    "Sign in against LDAP or Active Directory",
    "More than one directory, each with its own login button",
    "LDAPS or StartTLS for encrypted connections",
    "Make members of an admin group Termix admins",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.8.0",
  },
  capabilities: [
    "db:own",
    "secrets:own",
    "network:serve",
    "auth:provide",
    "ui:surface",
    "network:sockets",
  ],
  contributes: {
    auth: {
      loginMethods: ["ldap"],
    },
    permissions: [
      {
        name: "manage",
        titleKey: "permissions.manage.title",
        descriptionKey: "permissions.manage.description",
        defaultRoles: ["admin"],
      },
    ],
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
