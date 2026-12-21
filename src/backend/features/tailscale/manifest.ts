import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * The Tailscale plugin's id, kept for the "tailscale" auth type only. The
 * device list, admin API key, alerts and cards did not come back.
 */
export const manifest: PluginManifest = {
  id: "tailscale",
  name: "Tailscale",
  version: "1.3.1",
  description: "Connect with Tailscale SSH, with no credentials stored.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/tailscale",
  video: "https://www.youtube.com/watch?v=NfibAkXDvJk",
  category: "Networking",
  icon: "Network",
  features: [
    "Connect with Tailscale SSH, with no credentials stored",
    "Check mode shows the login link in the terminal",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: ["auth:provide"],
  contributes: {
    auth: {
      sshAuthTypes: ["tailscale"],
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
