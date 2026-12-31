import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPluginAssetsRouter } from "../../plugins/assets.js";

// The Linux AppImage runs from /tmp/.mount_<id>/, so the frame build sits
// under a dot folder there.
let root = "";
let server: Server;
let baseUrl = "";

function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-dot-folder-"));
  const ui = path.join(root, ".mount_x", "resources", "dist");
  const frameDir = path.join(ui, "frame");
  write(path.join(frameDir, "frame.html"), "<!doctype html>frame");
  write(path.join(frameDir, "assets/frame-abc.js"), "export {}");
  write(path.join(frameDir, "assets/.hidden.js"), "hidden");
  write(path.join(frameDir, ".secret/x.js"), "hidden");
  write(path.join(ui, "fonts/Mono-Regular.woff2"), "font");
  write(path.join(ui, "secret.js"), "nope");

  const framed = {
    id: "framed",
    dir: path.join(root, "framed"),
    source: "bundled",
    state: "active" as const,
    manifest: {
      id: "framed",
      version: "1.0.0",
      engine: { termix: ">=26.11.2-0", api: "^2.0.0" },
      capabilities: [],
    } as never,
  };
  write(path.join(framed.dir, "dist/frontend.js"), "export {}");
  // Unreadable, so send itself fails after the lookup found the file.
  for (const file of [
    path.join(frameDir, "assets/locked.js"),
    path.join(framed.dir, "dist/locked.js"),
    path.join(framed.dir, "dist/locked.js.map"),
  ]) {
    write(file, "locked");
    fs.chmodSync(file, 0);
  }
  const app = express();
  app.use(
    "/plugin-assets",
    createPluginAssetsRouter(
      (id) => (id === "framed" ? (framed as never) : undefined),
      {
        frameDir: () => frameDir,
        framePage: () => ({ html: "frame", version: "0123456789abcdef" }),
      },
    ),
  );
  server = await new Promise<Server>((resolve) => {
    const created = app.listen(0, "127.0.0.1", () => resolve(created));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(root, { recursive: true, force: true });
});

describe("frame runtime served from a dot folder", () => {
  it("serves the shared runtime and fonts", async () => {
    for (const file of ["assets/frame-abc.js", "fonts/Mono-Regular.ttf"]) {
      const res = await fetch(
        `${baseUrl}/plugin-assets/_runtime/0123456789abcdef/${file}`,
      );
      expect(res.status, file).toBe(200);
      expect(res.headers.get("cache-control"), file).toBe(
        "public, max-age=31536000, immutable",
      );
    }
  });

  it("serves the runtime under a plugin's _frame path", async () => {
    const res = await fetch(
      `${baseUrl}/plugin-assets/framed/_frame/assets/frame-abc.js`,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("export {}");
  });

  it("still refuses dotfiles inside the frame and escapes", async () => {
    for (const target of [
      "_runtime/0123456789abcdef/assets/.hidden.js",
      "_runtime/0123456789abcdef/.secret/x.js",
      "framed/_frame/assets/.hidden.js",
      "framed/_frame/.secret/x.js",
      "framed/missing.js",
    ]) {
      const res = await fetch(`${baseUrl}/plugin-assets/${target}`);
      expect(res.status, target).toBe(404);
      expect(res.headers.get("cache-control"), target).toBe("no-store");
    }
    for (const target of [
      "_runtime/0123456789abcdef/%2e%2e/secret.js",
      "_runtime/0123456789abcdef/fonts/../../secret.js",
    ]) {
      const res = await fetch(`${baseUrl}/plugin-assets/${target}`);
      expect(res.status, target).toBe(404);
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    "does not cache a file that fails to send",
    async () => {
      for (const target of [
        "_runtime/0123456789abcdef/assets/locked.js",
        "framed/locked.js",
        "framed/locked.js.map?v=1",
      ]) {
        const res = await fetch(`${baseUrl}/plugin-assets/${target}`);
        expect(res.status, target).toBe(404);
        expect(res.headers.get("cache-control"), target).toBe("no-store");
      }
    },
  );
});
