import { afterEach, describe, expect, it } from "vitest";
import {
  parseDiskDetail,
  parseDiskSummary,
  parseSize,
  readDiskUsage,
} from "../../../features/docker/disk.js";
import { dockerClient, startServer, type TestServer } from "./server.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const NAMED = "data";
const UNNAMED =
  "db43c25b809e89e2a0a16b51c024346c85dab3a8938a2a17cb62a9ed29ba965e";

const DETAIL = `Images space usage:

REPOSITORY              TAG          IMAGE ID       CREATED        SIZE      SHARED SIZE   UNIQUE SIZE   CONTAINERS
nginx                   alpine       1111aaaa1111   2 weeks ago    70.4MB    0B            70.4MB        1
redis                   7            2222bbbb2222   15 hours ago   87.9MB    12.76MB       75MB          0
<none>                  <none>       3333cccc3333   15 hours ago   10MB      0B            10MB          0
termix-rollback/web-1   4444dddd4444   4444dddd4444   3 weeks ago    60MB      0B            60MB          0

Containers space usage:

CONTAINER ID   IMAGE          COMMAND                  LOCAL VOLUMES   SIZE      CREATED        STATUS                      NAMES
20e5ba3b50df   nginx:alpine   "nginx -g 'daemon…"      0               545kB     8 hours ago    Up 5 hours (healthy)        web
94501196b9ba   redis:7        "sh  /start.sh"          1               5.44MB    15 hours ago   Exited (0) 14 hours ago     old

Local Volumes space usage:

VOLUME NAME   LINKS     SIZE
${NAMED}          0         20.74MB
${UNNAMED}   0         676.5kB
used          1         1kB

Build cache usage: 5.708GB

CACHE ID       CACHE TYPE     SIZE      CREATED        LAST USED      USAGE     SHARED
4uh37qfddomh   regular        169MB     5 weeks ago    5 weeks ago    2         false
`;

const SUMMARY = [
  '{"Reclaimable":"145MB (38%)","Size":"228MB","TotalCount":"4","Type":"Images"}',
  '{"Reclaimable":"5.44MB (90%)","Size":"6MB","TotalCount":"2","Type":"Containers"}',
  '{"Reclaimable":"21.4MB (99%)","Size":"21.4MB","TotalCount":"3","Type":"Local Volumes"}',
  '{"Reclaimable":"2.876GB","Size":"5.708GB","TotalCount":"134","Type":"Build Cache"}',
].join("\n");

const KEPT =
  "4444dddd4444\ttermix-rollback/web-1:4444dddd4444\n1111aaaa1111\tnginx:alpine\n";

async function ready(
  setup: (client: ReturnType<typeof dockerClient>) => void = () => {},
) {
  const client = dockerClient();
  client.reply(/ system df -v/, { stdout: DETAIL });
  client.reply(/ system df --format/, { stdout: SUMMARY });
  setup(client);
  server = await startServer({ client });
  await server.request("POST", "/ssh/connect", {
    body: { sessionId: "s1", hostId: 7 },
  });
  return server;
}

const argv = () => server!.client.commands.join("\n");
const prune = (body: unknown) =>
  server!.request("POST", "/disk/s1/prune", { body });

describe("disk use parsing", () => {
  it("reads sizes the way Docker writes them", () => {
    expect(parseSize("87.9MB")).toBe(87_900_000);
    expect(parseSize("2B")).toBe(2);
    expect(parseSize("7.328GB (38%)")).toBe(7_328_000_000);
    expect(parseSize("")).toBe(0);
  });

  it("reads each table", () => {
    const parsed = parseDiskDetail(DETAIL);
    expect(parsed.images).toHaveLength(4);
    expect(parsed.images[1]).toMatchObject({
      repository: "redis",
      uniqueSize: 75_000_000,
      containers: 0,
    });
    expect(parsed.containers.map((c) => [c.name, c.running, c.size])).toEqual([
      ["web", true, 545_000],
      ["old", false, 5_440_000],
    ]);
    expect(parsed.volumes.map((v) => [v.name, v.named, v.links])).toEqual([
      ["data", true, 0],
      [UNNAMED, false, 0],
      ["used", true, 1],
    ]);
    expect(parseDiskDetail("nothing").volumes).toEqual([]);
  });

  it("reads Podman's array summary", () => {
    const map = parseDiskSummary(
      '[{"Type":"Images","TotalCount":2,"Size":"70.45MB","Reclaimable":"0B (0%)"}]',
    );
    expect(map.get("Images")).toEqual({
      size: 70_450_000,
      reclaimable: 0,
      count: 2,
    });
    expect(parseDiskSummary("not json").size).toBe(0);
  });
});

describe("Podman disk use", () => {
  it("counts what a prune frees from the images, not Podman's total", async () => {
    const usage = await readDiskUsage(async (args) => {
      if (args === "system df -v") return DETAIL;
      if (args.startsWith("system df")) {
        return '[{"Type":"Images","TotalCount":4,"Size":"228MB","Reclaimable":"-6.164e+07B (-78%)"}]';
      }
      return KEPT;
    }, true);
    expect(usage.summary.images.reclaimable).toBe(85_000_000);
    expect(usage.summary.buildCache).toBeNull();
  });
});

describe("disk use routes", () => {
  it("leaves kept images out of what a prune frees", async () => {
    await ready((client) => {
      client.reply(/ image ls --format/, { stdout: KEPT });
    });
    const res = await server!.request("GET", "/disk/s1");
    expect(res.status).toBe(200);
    expect(res.body.summary.images.reclaimable).toBe(85_000_000);
    expect(res.body.summary.buildCache.reclaimable).toBe(2_876_000_000);
    expect(
      res.body.images.find((i: { kept: boolean }) => i.kept).repository,
    ).toBe("termix-rollback/web-1");
  });

  it("removes unused images by name when one is kept", async () => {
    await ready((client) => {
      client.reply(/ image ls --format "\{\{\.ID\}\}\\t\{\{\.Repository\}\}:/, {
        stdout: KEPT,
      });
      client.reply(
        / image ls --format "\{\{\.ID\}\}\\t\{\{\.Repository\}\}\\t/,
        {
          stdout:
            "1111aaaa1111\tnginx\talpine\n2222bbbb2222\tredis\t7\n3333cccc3333\t<none>\t<none>\n4444dddd4444\ttermix-rollback/web-1\t4444dddd4444\n",
        },
      );
    });
    const res = await prune({ kind: "unused-images" });
    expect(res.body.success).toBe(true);
    expect(argv()).toContain("image rm redis:7 3333cccc3333");
    expect(argv()).not.toContain("image prune -f -a");
  });

  it("uses image prune when nothing is kept", async () => {
    await ready((client) => {
      client.reply(/ image prune -f -a/, {
        stdout: "Total reclaimed space: 1.2GB\n",
      });
    });
    const res = await prune({ kind: "unused-images" });
    expect(res.body.freed).toBe("1.2GB");
  });

  it("removes only unnamed volumes without a list", async () => {
    await ready((client) => {
      client.reply(/ volume ls --filter dangling=true/, {
        stdout: `${NAMED}\n${UNNAMED}\nother\n`,
      });
    });
    const unnamed = await prune({ kind: "unnamed-volumes" });
    expect(unnamed.body.removed).toEqual([UNNAMED]);
    expect(argv()).toContain(`volume rm ${UNNAMED}`);

    const named = await prune({
      kind: "named-volumes",
      names: [NAMED, "not-there"],
    });
    expect(named.body.removed).toEqual([NAMED]);
    expect(argv()).not.toMatch(/volume rm .*other/);
    expect(argv()).not.toContain("volume prune");
  });

  it("prunes containers, dangling images and the build cache", async () => {
    await ready((client) => {
      client.reply(/ container prune -f/, {
        stdout: "Total reclaimed space: 5.4MB\n",
      });
      client.reply(/ builder prune -a -f/, { stdout: "ID\nTotal:\t2.8GB\n" });
      client.reply(/ image prune -f/, { code: 1, stderr: "daemon busy" });
    });
    expect((await prune({ kind: "containers" })).body.freed).toBe("5.4MB");
    expect((await prune({ kind: "build-cache" })).body.freed).toBe("2.8GB");
    const failed = await prune({ kind: "dangling-images" });
    expect(failed.status).toBe(422);
    expect(failed.body.error).toContain("daemon busy");
    expect((await prune({ kind: "everything" })).status).toBe(400);
  });
});
