import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Classic Themes plugin had. */
export const manifest: PluginManifest = {
  id: "classic-themes",
  name: "Classic Themes",
  version: "1.2.0",
  description:
    "Light, dark, high contrast, color blind and seven more color themes for Termix.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/classic-themes",
  video: "https://www.youtube.com/watch?v=lLlFMEv8uxA",
  category: "Productivity",
  icon: "Palette",
  features: [
    "Light and dark themes",
    "High contrast and color blind friendly themes",
    "Dracula, Catppuccin, Nord, Solarized, Tokyo Night, One Dark and Gruvbox",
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
