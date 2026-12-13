import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Classic Themes plugin had. */
export const manifest: PluginManifest = {
  id: "classic-themes",
  name: "Classic Themes",
  version: "1.2.0",
  description:
    "Dark and Light themes that follow the system, plus theme files for your own colors.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/classic-themes",
  video: "https://www.youtube.com/watch?v=lLlFMEv8uxA",
  category: "Productivity",
  icon: "Palette",
  features: [
    "Dark and Light themes that follow the system",
    "Theme files: import, export and share your own colors",
    "Compact, normal and roomy density",
  ],
  env: [],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [],
  contributes: {},
  platforms: ["linux", "win32", "darwin"],
};
