import { afterEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  build,
  builtInIds,
  canRun,
  fetchPackage,
  parseReleaseUrl,
  pickReleases,
  pluginApiVersion,
  writeTar,
} from "./build-old-plugins.mjs";
import { readOfflineFile } from "../src/backend/upgrade/old-plugins/offline";

const cleanups: Array<() => void> = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-old-plugins-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

const OPTIONS = { coreVersion: "27.1.0", apiVersion: "2.0.0" };
const CERT = { signed: { keyId: "online-1" }, sig: "root-sig" };
const sha = (text: string) =>
  crypto.createHash("sha256").update(text).digest("hex");

function release(version: string, extra: Record<string, unknown> = {}) {
  return {
    version,
    api: "2",
    url: `https://github.com/Termix-SSH/Plugin-Notes/releases/download/v${version}/notes.tmxplug`,
    sha256: sha(version),
    signatures: [{ keyId: "online-1", sig: `sig-${version}` }],
    ...extra,
  };
}

describe("canRun", () => {
  it("needs a known API major", () => {
    expect(canRun({ api: "2" }, OPTIONS)).toBe(true);
    expect(canRun({ api: "1" }, OPTIONS)).toBe(false);
    expect(canRun({ api: "3" }, OPTIONS)).toBe(false);
    expect(canRun({}, OPTIONS)).toBe(false);
  });

  it("checks the engine ranges", () => {
    expect(canRun({ api: "2", engine: { termix: ">=27.1.0" } }, OPTIONS)).toBe(
      true,
    );
    expect(canRun({ api: "2", engine: { termix: ">=28.0.0" } }, OPTIONS)).toBe(
      false,
    );
    expect(canRun({ api: "2", engine: { api: "^3.0.0" } }, OPTIONS)).toBe(
      false,
    );
  });
});

describe("pickReleases", () => {
  it("picks the newest stable release from versions and gated", () => {
    const index = {
      certs: [CERT],
      plugins: [
        {
          id: "notes",
          versions: [release("1.0.0"), release("1.3.0-beta.1")],
          gated: [release("1.2.0"), release("2.0.0", { api: "9" })],
        },
      ],
    };
    const { picked, skipped } = pickReleases(index, {
      ...OPTIONS,
      builtIn: [],
    });
    expect(skipped).toEqual([]);
    expect(picked).toHaveLength(1);
    expect(picked[0]).toMatchObject({ id: "notes", version: "1.2.0" });
    expect(JSON.parse(picked[0].sig)).toEqual({
      v: 2,
      keyId: "online-1",
      sig: "sig-1.2.0",
      cert: CERT,
    });
  });

  it("leaves out built-ins and skips looks and unsigned plugins", () => {
    const index = {
      certs: [CERT],
      plugins: [
        { id: "snippets", versions: [release("1.0.0")] },
        { id: "wall", contributes: ["layouts"], versions: [release("1.0.0")] },
        {
          id: "unsigned",
          versions: [release("1.0.0", { signatures: [{ keyId: "x" }] })],
        },
        { id: "future", versions: [release("1.0.0", { api: "5" })] },
      ],
    };
    const { picked, skipped } = pickReleases(index, {
      ...OPTIONS,
      builtIn: ["snippets"],
    });
    expect(picked).toEqual([]);
    expect(skipped).toEqual([
      { id: "wall", reason: "retired look" },
      { id: "unsigned", reason: "no chain signature" },
      { id: "future", reason: "no release this core can run" },
    ]);
  });
});

describe("parseReleaseUrl", () => {
  it("splits a release download URL", () => {
    expect(
      parseReleaseUrl(
        "https://github.com/Termix-SSH/Plugin-Notes/releases/download/v1.0.0/notes.tmxplug",
      ),
    ).toEqual({
      owner: "Termix-SSH",
      repo: "Plugin-Notes",
      tag: "v1.0.0",
      name: "notes.tmxplug",
    });
  });

  it("refuses anything else", () => {
    expect(() => parseReleaseUrl("https://example.com/notes.tmxplug")).toThrow(
      /not a GitHub release URL/,
    );
  });
});

function fakeGitHub(body: string, digest = `sha256:${sha(body)}`) {
  return vi.fn(
    async (url: string, init?: { headers?: Record<string, string> }) => {
      if (url.endsWith("/releases/tags/v1.0.0")) {
        return new Response(
          JSON.stringify({
            assets: [{ id: 7, name: "notes.tmxplug", digest }],
          }),
        );
      }
      if (url.endsWith("/releases/assets/7")) {
        expect(init?.headers?.Accept).toBe("application/octet-stream");
        return new Response(body);
      }
      return new Response("missing", { status: 404 });
    },
  );
}

const ITEM = {
  id: "notes",
  version: "1.0.0",
  url: "https://github.com/Termix-SSH/Plugin-Notes/releases/download/v1.0.0/notes.tmxplug",
  sha256: sha("package"),
  sig: "{}",
};

describe("fetchPackage", () => {
  it("downloads through the API with the token", async () => {
    const fetchImpl = fakeGitHub("package");
    const buffer = await fetchPackage(ITEM, { token: "t", fetchImpl });
    expect(buffer.toString()).toBe("package");
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer t");
  });

  it("refuses an asset whose digest is not the index's", async () => {
    await expect(
      fetchPackage(ITEM, {
        token: "t",
        fetchImpl: fakeGitHub("package", "sha256:00"),
      }),
    ).rejects.toThrow(/does not match the index/);
  });

  it("refuses bytes that are not the index's", async () => {
    await expect(
      fetchPackage(ITEM, {
        token: "t",
        fetchImpl: fakeGitHub("other", `sha256:${sha("package")}`),
      }),
    ).rejects.toThrow(/downloaded file does not match/);
  });

  it("says when the asset is missing", async () => {
    await expect(
      fetchPackage(
        { ...ITEM, url: ITEM.url.replace("notes.tmxplug", "x.tmxplug") },
        { token: "t", fetchImpl: fakeGitHub("package") },
      ),
    ).rejects.toThrow(/is not on v1.0.0/);
  });
});

describe("writeTar", () => {
  it("writes a file core can read back", async () => {
    const out = path.join(tempDir(), "termix-old-plugins.tar");
    await writeTar(
      [{ id: "notes", buffer: Buffer.from("package"), sig: '{"v":2}' }],
      out,
    );
    const packages = readOfflineFile(fs.readFileSync(out));
    expect([...packages.keys()]).toEqual(["notes"]);
    expect(packages.get("notes")?.buffer.toString()).toBe("package");
    expect(packages.get("notes")?.signature).toBe('{"v":2}');
  });
});

describe("build", () => {
  it("reads built-ins and API versions from this checkout", () => {
    const list = fs.readFileSync(
      new URL("../src/backend/features/list.ts", import.meta.url),
      "utf8",
    );
    const listed = [...list.matchAll(/from "\.\/([^/"]+)\/manifest\.js"/g)];
    expect(builtInIds()).toEqual(listed.map((match) => match[1]).sort());
    expect(pluginApiVersion()).toMatch(/^2\./);
  });

  it("needs a token", async () => {
    await expect(build({ out: "x.tar", token: "" })).rejects.toThrow(
      /GH_TOKEN/,
    );
  });

  it("packs every picked plugin from an index file", async () => {
    const dir = tempDir();
    const indexFile = path.join(dir, "index.json");
    fs.writeFileSync(
      indexFile,
      JSON.stringify({
        certs: [CERT],
        plugins: [
          {
            id: "notes",
            versions: [{ ...release("1.0.0"), sha256: sha("package") }],
          },
          { id: "ssh-terminal", versions: [release("1.0.0")] },
        ],
      }),
    );
    const out = path.join(dir, "termix-old-plugins.tar");
    const result = await build({
      out,
      index: indexFile,
      token: "t",
      fetchImpl: fakeGitHub("package"),
      log: () => {},
    });
    expect(result.packed).toEqual(["notes"]);
    expect([...readOfflineFile(fs.readFileSync(out)).keys()]).toEqual([
      "notes",
    ]);
  });
});
