import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the TOTP plugin had. */
export const manifest: PluginManifest = {
  id: "totp",
  name: "TOTP",
  version: "1.1.0",
  description:
    "Two-factor sign in with a code from an authenticator app, with backup codes.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/totp",
  video: "https://www.youtube.com/watch?v=uatzRXnX5i8",
  category: "Access & Security",
  icon: "ShieldCheck",
  features: [
    "Works with any authenticator app",
    "Backup codes in case you lose your phone",
    "More than one device",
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
    "db:core-refs",
  ],
  contributes: {
    auth: {
      secondFactors: ["totp"],
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
