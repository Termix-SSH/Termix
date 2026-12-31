import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigFromFile } from "vite";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

// No type check covers these files, and a missing import stops every build.
it.each(["vite.config.ts", "packages/plugin-kit/vite.config.ts"])(
  "%s loads",
  async (file) => {
    const loaded = await loadConfigFromFile(
      { command: "build", mode: "production" },
      path.join(root, file),
    );
    expect(loaded?.config.plugins).toBeTruthy();
  },
);
