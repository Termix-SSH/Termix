// @vitest-environment node
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { S3Client, S3Error, type S3Settings } from "../../network/s3/client.js";
import { signS3 } from "../../network/s3/sigv4.js";
import { parseXml, childText, escapeXml } from "../../network/s3/xml.js";
import { FAKE_KEYS, startFakeS3 } from "../fixtures/fake-s3.js";

const EMPTY =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

describe("signature version 4", () => {
  // The examples in the S3 API reference
  const docs = {
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    payloadHash: EMPTY,
    now: new Date("2013-05-24T00:00:00Z"),
  };

  it("signs a ranged GET", () => {
    const headers = signS3({
      ...docs,
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      headers: { range: "bytes=0-9" },
    });
    expect(headers.authorization).toContain(
      "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("signs a list with a query", () => {
    const headers = signS3({
      ...docs,
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J",
    });
    expect(headers.authorization).toContain(
      "Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
    );
  });
});

describe("xml", () => {
  it("reads nested values and unescapes them", () => {
    const root = parseXml(
      `<?xml version="1.0"?><A><B>x &amp; ${escapeXml("<y>")} &#65;</B></A>`,
    );
    expect(childText(root, "B")).toBe("x & <y> A");
  });

  it("reads attributes, empty tags and comments", () => {
    const root = parseXml(
      '<!DOCTYPE x><A xmlns="urn:x">\n <B a="1"/><!-- no --><C >1</C ></A>',
    );
    expect(root.children.map((c) => [c.name, c.text])).toEqual([
      ["B", ""],
      ["C", "1"],
    ]);
  });

  it("stays quick on an answer made to be slow", () => {
    const size = 2 * 1024 * 1024;
    const started = Date.now();
    for (const text of [
      `<${"a".repeat(size)}`,
      `<a${" ".repeat(size)}`,
      "<a ".repeat(size / 3),
      "<?".repeat(size / 2),
      "<a>".repeat(size / 3),
    ]) {
      parseXml(text);
    }
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("addresses", () => {
  const settings: S3Settings = {
    endpoint: "https://s3.example.com",
    region: "us-east-1",
    pathStyle: true,
    ...FAKE_KEYS,
  };

  it("builds path style and virtual host addresses", () => {
    expect(new S3Client(settings, "bucket").url("a dir/f+.bin")).toBe(
      "https://s3.example.com/bucket/a%20dir/f%2B.bin",
    );
    expect(
      new S3Client({ ...settings, pathStyle: false }, "bucket").url("f"),
    ).toBe("https://bucket.s3.example.com/f");
  });

  it("keeps the bucket in the path for an IP address", () => {
    expect(
      new S3Client(
        { ...settings, pathStyle: false, endpoint: "http://10.0.0.5:9000" },
        "bucket",
      ).url("f"),
    ).toBe("http://10.0.0.5:9000/bucket/f");
  });

  it("allows a listed private endpoint with its bucket name", async () => {
    let allowed: readonly string[] = [];
    const client = new S3Client(
      { ...settings, pathStyle: false, endpoint: "https://nas.lan" },
      "bucket",
      ["NAS.lan"],
      async (_url, _init, hosts = []) => {
        allowed = hosts;
        return new Response("<ListBucketResult/>");
      },
    );
    await client.list("");
    expect(allowed).toEqual(["nas.lan", "bucket.nas.lan"]);
  });
});

describe("against an S3 server", () => {
  let server: Awaited<ReturnType<typeof startFakeS3>>;
  let dir: string;
  let settings: S3Settings;
  const client = (over: Partial<S3Settings> = {}, hosts = ["127.0.0.1"]) =>
    new S3Client({ ...settings, ...over }, server.bucket, hosts, undefined, 1);

  beforeEach(async () => {
    server = await startFakeS3();
    dir = await mkdtemp(join(tmpdir(), "s3-client-"));
    settings = {
      endpoint: server.endpoint,
      region: "us-east-1",
      pathStyle: true,
      ...FAKE_KEYS,
    };
  });

  afterEach(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("puts, lists across pages, reads and removes", async () => {
    const s3 = client();
    await s3.put("t/a & b.txt", Buffer.from("one"));
    await s3.put("t/c.txt", Buffer.from("three"));
    await s3.put("other.txt", Buffer.from("x"));

    expect((await s3.list("t/")).map((o) => [o.key, o.size])).toEqual([
      ["t/a & b.txt", 3],
      ["t/c.txt", 5],
    ]);
    expect(await s3.list("t/", 1)).toHaveLength(1);
    expect(await s3.getText("t/a & b.txt", 100)).toBe("one");
    expect(await s3.size("t/c.txt")).toBe(5);

    await s3.remove("t/c.txt");
    expect(server.objects.has("t/c.txt")).toBe(false);
  });

  it("uploads a small file with one request", async () => {
    const path = join(dir, "small");
    await writeFile(path, "small file");
    await client().uploadFile("small", path);
    expect(server.objects.get("small")!.toString()).toBe("small file");
    expect(server.requests).toHaveLength(1);
  });

  it("uploads a large file in parts", async () => {
    const path = join(dir, "large");
    const data = randomBytes(2500);
    await writeFile(path, data);
    const seen: number[] = [];
    await client().uploadFile("large", path, {
      partSize: 1000,
      onProgress: (bytes) => seen.push(bytes),
    });
    expect(server.objects.get("large")!.equals(data)).toBe(true);
    expect(seen).toEqual([1000, 2000, 2500]);
    expect(server.uploads.size).toBe(0);
  });

  it("gives up an unfinished upload", async () => {
    const path = join(dir, "large");
    await writeFile(path, randomBytes(2500));
    const stop = new AbortController();
    await expect(
      client().uploadFile("large", path, {
        partSize: 1000,
        signal: stop.signal,
        onProgress: () => stop.abort(),
      }),
    ).rejects.toThrow();
    expect(server.objects.size).toBe(0);
    expect(server.uploads.size).toBe(0);
  });

  it("tries again after a server error", async () => {
    server.state.fail = 2;
    await client().put("k", Buffer.from("v"));
    expect(server.objects.get("k")!.toString()).toBe("v");
    server.state.fail = 3;
    await expect(client().put("k", Buffer.from("v"))).rejects.toMatchObject({
      problem: "refused",
      status: 500,
    });
  });

  it("says what is wrong", async () => {
    await expect(
      client({ secretAccessKey: "wrong" }).list(""),
    ).rejects.toMatchObject({ problem: "keys", code: "SignatureDoesNotMatch" });
    await expect(
      new S3Client(settings, "missing", ["127.0.0.1"]).list(""),
    ).rejects.toMatchObject({ problem: "noBucket" });
    await expect(client().size("nothing")).rejects.toMatchObject({
      problem: "notFound",
    });
    await expect(client({}, []).list("")).rejects.toMatchObject({
      problem: "privateAddress",
    });
    await expect(
      client({ endpoint: "http://169.254.169.254" }, ["169.254.169.254"]).list(
        "",
      ),
    ).rejects.toMatchObject({ problem: "blockedAddress" });
    await expect(
      client({ endpoint: "http://127.0.0.1:1" }).list(""),
    ).rejects.toBeInstanceOf(S3Error);
  });
});
