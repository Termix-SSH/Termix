import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the OPKSSH plugin had. */
export const manifest: PluginManifest = {
  id: "opkssh",
  name: "OPKSSH",
  version: "1.0.4",
  description:
    "Connect to hosts with short-lived OpenPubkey SSH certificates after signing in with your identity provider.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/opkssh",
  video: "https://www.youtube.com/watch?v=cXelOy3bp9Y",
  category: "Access & Security",
  icon: "ShieldCheck",
  features: [
    "Adds the OPKSSH auth type to hosts",
    "Sign in with your identity provider in the browser",
    "Certificates last 24 hours, so you sign in once a day",
    "Uses a pinned, checksum verified opkssh release",
  ],
  env: [
    {
      name: "OPKSSH_VERSION",
      description:
        "Use another opkssh release than the one Termix pins. Needs OPKSSH_SHA256 too.",
      default: "v0.19.2",
    },
    {
      name: "OPKSSH_SHA256",
      description:
        "SHA-256 of the opkssh binary for OPKSSH_VERSION. OPKSSH_SHA256_AMD64 and OPKSSH_SHA256_ARM64 set it per CPU.",
    },
    {
      name: "OPKSSH_SHA256_AMD64",
      description: "SHA-256 of the x64 binary for OPKSSH_VERSION.",
    },
    {
      name: "OPKSSH_SHA256_ARM64",
      description: "SHA-256 of the ARM64 binary for OPKSSH_VERSION.",
    },
    {
      name: "OPKSSH_BUNDLED_DIR",
      description:
        "Folder with a copy of opkssh baked into the image, used before downloading.",
      default: "opkssh-bundled",
    },
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "db:own",
    "files:own",
    "secrets:own",
    "hosts:read",
    "process:spawn",
    "network:outbound",
    "network:serve",
    "auth:provide",
    "ui:surface",
    "network:sockets",
  ],
  contributes: {
    auth: {
      sshAuthTypes: ["opkssh"],
    },
    settings: {
      admin: [
        {
          key: "redirectUri",
          type: "custom",
          component: "redirectUri",
          labelKey: "settings.redirectUri.label",
          descriptionKey: "settings.redirectUri.description",
        },
      ],
    },
    uses: ["terminal.overlay"],
  },
  platforms: ["linux", "win32", "darwin"],
};
