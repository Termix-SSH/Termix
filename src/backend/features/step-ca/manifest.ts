import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * The Step CA plugin's id. Its CA settings became a profile in SSH
 * Certificates; this keeps its certificate table and the sign-in callback
 * identity providers already redirect to.
 */
export const manifest: PluginManifest = {
  id: "step-ca",
  name: "Step CA",
  version: "1.2.0",
  description:
    "Serves the Step CA sign-in callback. Step CA profiles live in SSH Certificates now.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/step-ca",
  video: "https://www.youtube.com/watch?v=wMNp26dYWtk",
  category: "Access & Security",
  icon: "ShieldCheck",
  features: [
    "Keeps the redirect URI your identity provider already allows",
    "Certificates issued before the upgrade keep working",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: ["db:own", "secrets:own", "network:serve"],
  platforms: ["linux", "win32", "darwin"],
};
