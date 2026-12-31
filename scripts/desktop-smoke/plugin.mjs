import fs from "node:fs";
import path from "node:path";

// What a plugin may import from Termix (externals.mjs in the SDK). sharp is
// left out, as a native package needs more than this plugin asks for.
const PACKAGES = [
  "@termix-ssh/plugin-sdk/manifest",
  "@termix-ssh/plugin-sdk/ssh-certs",
  "axios",
  "cookie-parser",
  "drizzle-orm",
  "drizzle-orm/sqlite-core",
  "express",
  "multer",
  "ssh2",
  "ws",
];

const BACKEND = `
export async function activate(ctx) {
  ctx.http.router().get("/check", async (_req, res) => {
    const failed = [];
    for (const name of ${JSON.stringify(PACKAGES)}) {
      await import(name).catch((e) => failed.push(name + ": " + e.message));
    }
    res.json({ electron: !!process.versions.electron, failed });
  });
}
`;

/** A small plugin, put where a user's own plugins go, that says what it can load. */
export function addPlugin(pluginsDir) {
  const id = "smoke-plugin";
  const dir = path.join(pluginsDir, id);
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      id,
      name: "Smoke Plugin",
      version: "1.0.0",
      description: "Starts a plugin process in the packaged app",
      author: { name: "Termix" },
      license: "Apache-2.0",
      category: "Access & Security",
      icon: "Plug",
      engine: { termix: ">=26.11.2-0", api: "^2.0.0" },
      capabilities: ["network:serve"],
      platforms: ["linux", "win32", "darwin"],
    }),
  );
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, "dist/backend.js"), BACKEND);
  return id;
}
