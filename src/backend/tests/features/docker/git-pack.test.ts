import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkPack } from "../../../features/docker/git/pack.js";
import { fetchSnapshot } from "../../../features/docker/git/termix-git.js";
import { parseRepoUrl } from "../../../features/docker/git/urls.js";

const MB = 1024 * 1024;

function header(type: number, size: number): Buffer {
  const out = [];
  let rest = Math.floor(size / 16);
  let byte = (type << 4) | (size & 15);
  while (rest > 0) {
    out.push(byte | 128);
    byte = rest & 127;
    rest = Math.floor(rest / 128);
  }
  out.push(byte);
  return Buffer.from(out);
}

function packOf(objects: Buffer[], count = objects.length): Buffer {
  const head = Buffer.alloc(12);
  head.write("PACK");
  head.writeUInt32BE(2, 4);
  head.writeUInt32BE(count, 8);
  return Buffer.concat([head, ...objects, Buffer.alloc(20)]);
}

const blob = (data: Buffer) =>
  Buffer.concat([header(3, data.length), deflateSync(data)]);
const varint = (value: number) => {
  const out = [];
  while (value > 127) {
    out.push((value & 127) | 128);
    value = Math.floor(value / 128);
  }
  return Buffer.from([...out, value]);
};
const delta = (result: number) => {
  const data = Buffer.concat([varint(10), varint(result), Buffer.from([1])]);
  return Buffer.concat([
    header(7, data.length),
    Buffer.alloc(20),
    deflateSync(data),
  ]);
};

describe("the size of a git pack", () => {
  it("accepts a normal pack", async () => {
    await expect(
      checkPack(packOf([blob(Buffer.from("services: {}")), delta(200)])),
    ).resolves.toBeUndefined();
  });

  it("refuses one object that unpacks too far", async () => {
    const pack = packOf([blob(Buffer.alloc(60 * MB))]);
    expect(pack.length).toBeLessThan(MB);
    await expect(checkPack(pack)).rejects.toThrow("too big");
  });

  it("refuses a delta whose result is too big", async () => {
    await expect(checkPack(packOf([delta(60 * MB)]))).rejects.toThrow(
      "too big",
    );
  });

  it("refuses many objects that add up", async () => {
    const pack = packOf(Array(5).fill(blob(Buffer.alloc(MB))));
    await expect(checkPack(pack, 4 * MB)).rejects.toThrow("too big");
    await expect(checkPack(pack, 5 * MB)).resolves.toBeUndefined();
  });

  it("refuses a count no compose repository has", async () => {
    await expect(checkPack(packOf([], 5_000_000))).rejects.toThrow("too big");
  });
});

describe("reading a repository with such a pack", () => {
  let tmpRoot: string;
  beforeEach(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), "git-pack-"));
  });
  afterEach(() => rm(tmpRoot, { recursive: true, force: true }));

  it("stops before it is unpacked", async () => {
    const oid = "a".repeat(40);
    const line = (text: string | Buffer) => {
      const data = Buffer.from(text);
      const size = (data.length + 4).toString(16).padStart(4, "0");
      return Buffer.concat([Buffer.from(size), data]);
    };
    const end = Buffer.from("0000");
    const refs = Buffer.concat([
      line("# service=git-upload-pack\n"),
      end,
      line(`${oid} HEAD\0side-band-64k shallow symref=HEAD:refs/heads/main\n`),
      line(`${oid} refs/heads/main\n`),
      end,
    ]);
    const pack = packOf([blob(Buffer.alloc(60 * MB))]);
    const parts: Buffer[] = [line(`shallow ${oid}\n`), end, line("NAK\n")];
    for (let i = 0; i < pack.length; i += 60_000) {
      const part = pack.subarray(i, i + 60_000);
      parts.push(line(Buffer.concat([Buffer.from([1]), part])));
    }
    const reply = Buffer.concat([...parts, end]);
    const http = {
      request: async ({ url, method }: { url: string; method?: string }) => ({
        url,
        method: method ?? "GET",
        statusCode: 200,
        statusMessage: "OK",
        headers: {
          "content-type":
            method === "POST"
              ? "application/x-git-upload-pack-result"
              : "application/x-git-upload-pack-advertisement",
        },
        body: (async function* () {
          yield new Uint8Array(method === "POST" ? reply : refs);
        })(),
      }),
    };

    await expect(
      fetchSnapshot({
        repo: parseRepoUrl("https://git.lan/a/b"),
        auth: null,
        branch: null,
        depth: 1,
        tmpRoot,
        http,
      } as Parameters<typeof fetchSnapshot>[0]),
    ).rejects.toThrow("too big");
  });
});
