import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { startLiveHost, type LiveHost } from "./helpers.js";

let live: LiveHost;
let dir: string;
const realPath = process.env.PATH;
const has = (program: string) =>
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((folder) => fs.existsSync(path.join(folder, program)));

const names = () => fs.readdirSync(dir).sort();
const at = (name: string) => path.join(dir, name);
const read = (name: string) => fs.readFileSync(at(name), "utf8");

beforeAll(async () => {
  live = await startLiveHost();
});
afterAll(() => live.close());
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(live.root, "case "));
});
afterEach(() => {
  process.env.PATH = realPath;
  for (const key of Object.keys(live.ssh.faults))
    delete live.ssh.faults[key as keyof typeof live.ssh.faults];
});

const compress = (
  format: string,
  files: string[],
  archiveName = `out.${format}`,
) =>
  live.post("/compressFiles", {
    paths: files.map(at),
    archiveName,
    format,
  });

const FORMATS = (
  [
    ["zip", "zip"],
    ["tar.gz", "tar"],
    ["tar", "tar"],
    ["7z", "7z"],
  ] as const
)
  .filter(([, program]) => has(program))
  .map(([format]) => format);

describe.skipIf(process.platform === "win32")("making an archive", () => {
  const NAME = '-it\'s "a"\n$(x)';

  it.each(FORMATS)("packs odd names and links as links into %s", async (f) => {
    const outside = fs.mkdtempSync(path.join(live.root, "outside-"));
    fs.writeFileSync(path.join(outside, "secret"), "secret");
    fs.mkdirSync(at("in"));
    // unzip itself writes a newline in a name as ^J.
    const name = f === "zip" ? NAME.replace("\n", "") : NAME;
    fs.writeFileSync(at(`in/${name}`), "content");
    fs.symlinkSync(outside, at("in/link"));
    fs.symlinkSync("loop", at("in/loop"));
    const res = await compress(f, ["in"]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.archivePath).toBe(at(`out.${f}`));
    expect(names()).toEqual(["in", `out.${f}`]);

    fs.mkdirSync(at("back"));
    const back = await live.post("/extractArchive", {
      archivePath: at(`out.${f}`),
      extractPath: at("back"),
    });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(read(`back/in/${name}`)).toBe("content");
    expect(fs.lstatSync(at("back/in/link")).isSymbolicLink()).toBe(true);
  });

  it.each(FORMATS)("never takes a name that is there: %s", async (f) => {
    fs.writeFileSync(at("a"), "a");
    fs.writeFileSync(at(`out.${f}`), "mine");
    expect((await compress(f, ["a"])).status).toBe(409);
    expect(read(`out.${f}`)).toBe("mine");
    expect(names()).toEqual(["a", `out.${f}`]);
  });

  it.each(FORMATS)("leaves nothing on a full disk: %s", async (f) => {
    fs.writeFileSync(at("a"), crypto.randomBytes(200_000));
    live.ssh.faults.prefix = "trap '' XFSZ; ulimit -f 8; ";
    const res = await compress(f, ["a"]);
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.partial).toBe(false);
    expect(names()).toEqual(["a"]);
  });

  it.skipIf(process.getuid?.() === 0).each(FORMATS)(
    "keeps the archive when some files can't be read: %s",
    async (f) => {
      fs.mkdirSync(at("in"));
      fs.writeFileSync(at("in/a"), "a");
      fs.writeFileSync(at("in/b"), "b", { mode: 0 });
      const res = await compress(f, ["in"]);
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body).toMatchObject({
        partial: true,
        archivePath: at(`out.${f}`),
      });
      expect(res.body.error).toContain("some files could not be read");
      expect(names()).toEqual(["in", `out.${f}`]);
    },
  );

  it("packs files from different folders", async () => {
    fs.mkdirSync(at("x/y"), { recursive: true });
    fs.writeFileSync(at("x/y/same"), "1");
    fs.writeFileSync(at("same"), "2");
    const res = await compress("tar", ["x/y/same", "same"]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.archivePath).toBe(at("x/y/out.tar"));
    expect(
      execFileSync("tar", ["-tf", at("x/y/out.tar")])
        .toString()
        .trim()
        .split("\n"),
    ).toEqual(["./x/y/same", "./same"]);
  });

  it("says when the program is missing, and refuses the root", async () => {
    fs.writeFileSync(at("a"), "a");
    live.ssh.faults.prefix = "PATH=/nowhere; ";
    const res = await live.post("/compressFiles", {
      paths: [at("a")],
      archiveName: "out.zip",
    });
    expect(res.status).toBe(422);
    delete live.ssh.faults.prefix;
    for (const paths of [["/"], ["a"], [""]])
      expect(
        (await live.post("/compressFiles", { paths, archiveName: "o.zip" }))
          .status,
      ).toBe(400);
  });
});

describe.skipIf(process.platform === "win32")("unpacking one file", () => {
  const PACKERS = (
    [
      ["gz", "gzip"],
      ["bz2", "bzip2"],
      ["xz", "xz"],
    ] as const
  ).filter(([, program]) => has(program));

  it.each(PACKERS)("never replaces a file: .%s", async (ext, program) => {
    const name = "it's a -name";
    fs.writeFileSync(at(name), "packed");
    execFileSync(program, [at(name)]);
    const extract = (extractPath?: string) =>
      live.post("/extractArchive", {
        archivePath: at(`${name}.${ext}`),
        extractPath,
      });
    fs.mkdirSync(at("to"));
    expect((await extract(at("to"))).status).toBe(200);
    expect(read(`to/${name}`)).toBe("packed");

    fs.writeFileSync(at(name), "mine");
    const taken = await extract();
    expect(taken.status).toBe(422);
    expect(taken.body.error).toContain("already exists");
    expect(read(name)).toBe("mine");
  });

  it("removes a half unpacked file", async () => {
    fs.writeFileSync(at("a"), crypto.randomBytes(100_000));
    execFileSync("gzip", [at("a")]);
    fs.truncateSync(at("a.gz"), 50_000);
    const res = await live.post("/extractArchive", { archivePath: at("a.gz") });
    expect(res.status).toBe(422);
    expect(names()).toEqual(["a.gz"]);
  });
});

describe.skipIf(process.platform === "win32")("downloads", () => {
  const get = (name: string, route = "downloadFileStream", more = "") =>
    fetch(
      `${live.server.baseUrl}/${route}?sessionId=s1&path=${encodeURIComponent(at(name))}${more}`,
      { headers: { "x-test-user": "user-1" } },
    );

  it("reads a file whose size the host gives as 0", async () => {
    const res = await fetch(
      `${live.server.baseUrl}/downloadFileStream?sessionId=s1&path=/proc/version`,
      { headers: { "x-test-user": "user-1" } },
    );
    expect(await res.text()).toBe(fs.readFileSync("/proc/version", "utf8"));
  });

  it("answers the file as JSON, and refuses one too big for that", async () => {
    fs.writeFileSync(at("a"), "a");
    const res = await live.post("/downloadFile", { path: at("a") });
    expect(Buffer.from(res.body.content, "base64").toString()).toBe("a");
    fs.writeFileSync(at("big"), "");
    fs.truncateSync(at("big"), 257 * 1024 * 1024);
    const big = await live.post("/downloadFile", { path: at("big") });
    expect(big.status).toBe(400);
    expect(big.body.error).toContain("256MB");
  });

  it("fails when the connection drops half way", async () => {
    fs.mkdirSync(at("in"));
    fs.writeFileSync(at("in/a"), crypto.randomBytes(30_000_000));
    for (const [name, route, more] of [
      ["in/a", "downloadFileStream", ""],
      ["in", "downloadFolderStream", "&format=tar.gz"],
    ]) {
      const res = await get(name, route, more);
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      await reader.read();
      live.ssh.drop();
      await expect(
        (async () => {
          for (;;) if ((await reader.read()).done) return;
        })(),
      ).rejects.toThrow();
      await live.connect();
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    "still sends a folder with files it can't read",
    async () => {
      fs.mkdirSync(at("in"));
      fs.writeFileSync(at("in/a"), "a");
      fs.writeFileSync(at("in/b"), "b", { mode: 0 });
      for (const format of ["tar.gz", ...(has("zip") ? ["zip"] : [])]) {
        const res = await get(
          "in",
          "downloadFolderStream",
          `&format=${format}`,
        );
        expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(50);
      }
    },
  );

  it("keeps the session open while a download runs", async () => {
    fs.writeFileSync(at("a"), crypto.randomBytes(30_000_000));
    const res = await get("a");
    const reader = res.body!.getReader();
    await reader.read();
    await live.post("/disconnect");
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
    }
    expect(bytes).toBeGreaterThan(20_000_000);
    await live.connect();
  });
});
