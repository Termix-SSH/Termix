import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and docs the Serial plugin had. */
export const manifest: PluginManifest = {
  id: "serial",
  name: "Serial",
  version: "1.1.0",
  description:
    "Open a serial console to a router, switch or other device plugged into your computer.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/serial",
  video: "https://www.youtube.com/watch?v=IJ7Wvrz-JNE",
  category: "Terminal",
  icon: "Usb",
  features: [
    "Set the speed, data bits, stop bits, parity and flow control",
    "The desktop app talks to the device directly",
    "Browsers use the Web Serial API (Chrome, Edge or Firefox 151 and newer)",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: ["network:serve", "device:serial", "ui:surface"],
  contributes: {
    tabs: [
      {
        id: "serial",
        titleKey: "tab",
        icon: "Usb",
        openFrom: ["palette"],
      },
    ],
  },
  desktop: "local",
};
