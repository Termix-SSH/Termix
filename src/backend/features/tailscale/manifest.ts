import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * The Tailscale plugin's id, for the "tailscale" auth type and tailnet
 * devices as a host source. Its device list, alerts and cards did not come
 * back.
 */
export const manifest: PluginManifest = {
  id: "tailscale",
  name: "Tailscale",
  version: "1.3.1",
  description:
    "Connect with Tailscale SSH and import tailnet devices as hosts.",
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
    "Import devices from Tailscale or Headscale and keep them in sync",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "auth:provide",
    "network:outbound",
    "hosts:read",
    "hosts:write",
    "credentials:use",
    "users:impersonate",
  ],
  contributes: {
    auth: {
      sshAuthTypes: ["tailscale"],
    },
    settings: {
      admin: [
        {
          key: "privateHosts",
          type: "textarea",
          labelKey: "settings.privateHosts.label",
          descriptionKey: "settings.privateHosts.description",
          default: "",
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
