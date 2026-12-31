import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../../..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

describe.each(["docker/nginx.conf", "docker/nginx-https.conf"])(
  "%s",
  (file) => {
    const conf = read(file);

    // Installs outside Docker copy these files onto their own nginx, which has
    // no brotli module and may be too old for "http2 on".
    it("needs nothing a plain nginx lacks", () => {
      expect(conf).not.toMatch(/^\s*(load_module|brotli|http2 )/m);
    });

    it("takes the image's extras through includes that may match nothing", () => {
      expect(conf).toContain("include /app/nginx/image-modules*.conf;");
      const assets = /location \^~ \/assets\/ \{([^}]*)\}/.exec(conf)?.[1];
      expect(assets).toContain("include /app/nginx/image-assets*.conf;");
    });
  },
);

describe("the image's nginx extras", () => {
  it("loads brotli, serves .br files and turns on HTTP/2", () => {
    expect(read("docker/nginx-image/image-modules.conf")).toContain(
      "ngx_http_brotli_static_module.so",
    );
    expect(read("docker/nginx-image/image-assets.conf")).toContain(
      "brotli_static on;",
    );
    expect(read("docker/nginx-image/image-https.conf")).toContain("http2 on;");
    expect(read("docker/nginx-https.conf")).toContain(
      "include /app/nginx/image-https*.conf;",
    );
  });

  // Without it HTTP/2 uploads crawl on a far away server (64 KB a round trip).
  it("gives unbuffered uploads a larger window over HTTP/2", () => {
    const conf = read("docker/nginx-https.conf");
    const uploads = [...conf.matchAll(/location [^\n]*\{[^}]*\}/g)]
      .map((match) => match[0])
      .filter((block) => /proxy_request_buffering off/.test(block))
      .filter((block) => !/proxy_set_header Upgrade/.test(block));
    expect(uploads.length).toBeGreaterThanOrEqual(3);
    for (const block of uploads)
      expect(block).toContain("client_body_buffer_size 1m;");
  });

  it("is installed by the Dockerfile", () => {
    const dockerfile = read("docker/Dockerfile");
    expect(dockerfile).toContain("libnginx-mod-http-brotli-static");
    expect(dockerfile).toContain("COPY docker/nginx-image/ /app/nginx/");
    expect(dockerfile).toContain("node scripts/brotli-assets.mjs dist/assets");
  });
});

// Without it glibc keeps each password hash's 19 MB in the thread that made it.
it("the image makes glibc give big blocks back", () => {
  expect(read("docker/Dockerfile")).toMatch(/MALLOC_MMAP_THRESHOLD_=4194304/);
  expect(read("docker/Dockerfile")).toMatch(/MALLOC_ARENA_MAX=1/);
});
