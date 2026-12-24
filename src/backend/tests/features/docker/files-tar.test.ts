import { PassThrough, Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  ArchiveLimitError,
  copyFileTo,
  entryParts,
  readHead,
  readTree,
  tarHeader,
  tarPadding,
  TAR_END,
  UnsafeArchiveError,
} from "../../../features/docker/files/tar.js";
import { tarOf, type FixtureEntry } from "./tar-fixture.js";

const stream = (data: Buffer) => Readable.from([data]);
const tree = (entries: FixtureEntry[], max?: number) =>
  readTree(stream(tarOf(entries)), max);

async function content(data: Buffer, start = 0, length?: number) {
  const sink = new PassThrough();
  const chunks: Buffer[] = [];
  sink.on("data", (chunk: Buffer) => chunks.push(chunk));
  const found = await copyFileTo(stream(data), sink, start, length);
  return { found, text: Buffer.concat(chunks).toString() };
}

describe("tar from a host", () => {
  it.each([
    "/etc/passwd",
    "../outside",
    "a/../../outside",
    "./a/../..",
    "a/..",
  ])("refuses the name %s", async (name) => {
    expect(() => entryParts(name)).toThrow(UnsafeArchiveError);
    await expect(tree([{ path: name, body: "x" }])).rejects.toThrow(
      UnsafeArchiveError,
    );
    await expect(
      readHead(stream(tarOf([{ path: name, body: "x" }]))),
    ).rejects.toThrow(UnsafeArchiveError);
    await expect(content(tarOf([{ path: name, body: "x" }]))).rejects.toThrow(
      UnsafeArchiveError,
    );
  });

  it("refuses a NUL in a name", () => {
    expect(() => entryParts("a\0b")).toThrow(UnsafeArchiveError);
  });

  it("lists folders, files and links without following them", async () => {
    const found = await tree([
      { path: "./", type: "Directory" },
      { path: "./etc/", type: "Directory", mode: 0o755 },
      { path: "./etc/app.conf", body: "hi", uid: 1000, gid: 1000 },
      { path: "./out", type: "SymbolicLink", linkpath: "/etc/passwd" },
      { path: "./up", type: "SymbolicLink", linkpath: "../../.." },
    ]);
    expect([...found.get("")!.keys()]).toEqual(["etc", "out", "up"]);
    expect(found.get("")!.get("out")).toMatchObject({
      type: "link",
      linkTarget: "/etc/passwd",
    });
    expect(found.get("etc")!.get("app.conf")).toMatchObject({
      type: "file",
      size: 2,
      uid: 1000,
    });
  });

  it("drops hard links that point outside and ignores devices", async () => {
    const found = await tree([
      { path: "a", body: "1234" },
      { path: "same", type: "Link", linkpath: "a" },
      { path: "out", type: "Link", linkpath: "../../etc/passwd" },
      { path: "abs", type: "Link", linkpath: "/etc/passwd" },
      { path: "dev", type: "CharacterDevice" },
    ]);
    expect([...found.get("")!.keys()]).toEqual(["a", "same"]);
    expect(found.get("")!.get("same")).toMatchObject({ size: 4 });
  });

  it("builds folders that have no entry of their own", async () => {
    const found = await tree([{ path: "a/b/c.txt", body: "c" }]);
    expect(found.get("")!.get("a")!.type).toBe("directory");
    expect(found.get("a")!.get("b")!.type).toBe("directory");
    expect(found.get("a/b")!.has("c.txt")).toBe(true);
  });

  it("stops at the entry limit", async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ path: `f${i}` }));
    await expect(tree(many, 5)).rejects.toThrow(ArchiveLimitError);
  });

  it("copies one regular file, or part of it", async () => {
    const data = tarOf([{ path: "a.txt", body: "hello world" }]);
    expect(await content(data)).toEqual({ found: true, text: "hello world" });
    expect((await content(data, 6)).text).toBe("world");
    expect((await content(data, 2, 3)).text).toBe("llo");
    expect((await content(tarOf([]))).found).toBe(false);
  });

  it.each<FixtureEntry>([
    { path: "d/", type: "Directory" },
    { path: "l", type: "SymbolicLink", linkpath: "/etc/shadow" },
    { path: "d/nested", body: "x" },
  ])("does not copy $path as a file", async (entry) => {
    await expect(content(tarOf([entry]))).rejects.toThrow(UnsafeArchiveError);
  });

  it("writes headers the reader reads back, also for long names", async () => {
    const name = `${"long-name-".repeat(30)}é.txt`;
    const body = Buffer.from("data");
    const archive = Buffer.concat([
      tarHeader({
        path: name,
        type: "File",
        size: body.length,
        mode: 0o600,
        uid: 33,
        gid: 33,
      }),
      body,
      tarPadding(body.length),
      TAR_END,
    ]);
    const found = await readTree(stream(archive));
    expect(found.get("")!.get(name)).toMatchObject({
      size: 4,
      mode: 0o600,
      uid: 33,
    });
    expect(tarPadding(512)).toHaveLength(0);
  });
});
