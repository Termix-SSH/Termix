import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { core } from "./fake-core.js";

vi.mock("../../../database/repositories/factory.js", () =>
  import("./fake-core.js").then((m) => m.repositoryFactory),
);

const { checkFolder, dataFolder, locate, recordingFolder, safeSegment } =
  await import("../../../features/session-recording/storage.js");

beforeEach(() => {
  core.setUp();
  fs.mkdirSync(core.folder, { recursive: true });
});
afterEach(() => core.tearDown());

const at = (...parts: string[]) => path.join(core.dir, ...parts);

function link(target: string, name: string): string {
  fs.symlinkSync(target, at(name));
  return at(name);
}

describe("the folder an admin chooses", () => {
  it("takes a folder that can be written to, made when it is missing", async () => {
    expect(await checkFolder(at("recordings", "new"))).toBeNull();
    expect(fs.readdirSync(at("recordings", "new"))).toEqual([]);
  });

  it("takes the folder recordings are in by default", async () => {
    expect(await checkFolder(dataFolder())).toBeNull();
  });

  it.each([
    "recordings",
    "./recordings",
    "../recordings",
    "",
    "/srv/../etc",
    "/srv/recordings\0/x",
  ])("refuses %j, which is no full path", async (value) => {
    expect(await checkFolder(value)).toBe("notAbsolute");
  });

  it
    .runIf(process.platform === "linux")
    .each([
      "/",
      "/etc",
      "/etc/cron.d",
      "/usr/share/recordings",
      "/proc/self/cwd",
      "/dev/shm",
    ])("refuses the system folder %s", async (value) => {
    expect(await checkFolder(value)).toBe("notAllowed");
  });

  it("refuses Termix's own data and program folders, and what holds them", async () => {
    expect(await checkFolder(at("data"))).toBe("notAllowed");
    expect(await checkFolder(at("data", "uploads"))).toBe("notAllowed");
    expect(await checkFolder(core.dir)).toBe("notAllowed");
    expect(await checkFolder(path.join(process.cwd(), "src"))).toBe(
      "notAllowed",
    );
  });

  it("follows links before it decides", async () => {
    expect(await checkFolder(link("/etc", "looks-fine"))).toBe("notAllowed");
    expect(await checkFolder(at("looks-fine", "cron.d"))).toBe("notAllowed");
    expect(await checkFolder(link(at("data"), "own-data"))).toBe("notAllowed");
    expect(await checkFolder(link(at("gone"), "dangling"))).toBe("notAllowed");
    expect(fs.existsSync(at("gone"))).toBe(false);
  });

  it("refuses a file, and a folder it can't write to", async () => {
    fs.writeFileSync(at("file"), "");
    expect(await checkFolder(at("file"))).toBe("notAFolder");
    expect(await checkFolder(at("file", "below"))).toMatch(/not/);
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    fs.mkdirSync(at("locked"), { mode: 0o500 });
    expect(await checkFolder(at("locked"))).toBe("notWritable");
    expect(await checkFolder(at("locked", "below"))).toBe("notWritable");
  });
});

describe("finding a stored recording", () => {
  it("still finds old ones after the folder changed", async () => {
    fs.writeFileSync(path.join(core.folder, "a.cast"), "");
    fs.mkdirSync(at("first"));
    fs.writeFileSync(at("first", "b.cast"), "");

    expect(await recordingFolder()).toBe(core.folder);
    core.admin("folder", at("first"));
    expect(await recordingFolder()).toBe(at("first"));
    core.admin("folder", at("second"));
    await recordingFolder();

    for (const file of [
      path.join(core.folder, "a.cast"),
      at("first", "b.cast"),
    ]) {
      expect(await locate(file)).toBe(file);
    }
  });

  it("never leaves the folders recordings are kept in", async () => {
    fs.writeFileSync(at("other"), "secret");
    fs.symlinkSync(at("other"), path.join(core.folder, "link.cast"));
    expect(await locate(at("other"))).toBeNull();
    expect(await locate(path.join(core.folder, "link.cast"))).toBeNull();
    expect(await locate(`${core.folder}/../../../other`)).toBeNull();
    expect(await locate(core.folder)).toBeNull();
    expect(await locate(path.join(core.folder, "gone.cast"))).toBeNull();
    expect(await locate(null)).toBeNull();
  });

  it("copes with a damaged list of folders", async () => {
    core.storage.set("folders", "{");
    fs.writeFileSync(path.join(core.folder, "a.cast"), "");
    expect(await locate(path.join(core.folder, "a.cast"))).not.toBeNull();
  });
});

it("makes a folder name out of any user id", () => {
  expect(safeSegment("../../etc")).toBe("______etc");
  expect(safeSegment("")).toBe("_");
});
