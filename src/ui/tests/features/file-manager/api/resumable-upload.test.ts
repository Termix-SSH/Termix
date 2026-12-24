import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MB = 1024 * 1024;

const m = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/features/file-manager/api/client", () => ({
  getFileManagerApiForSession: () => m.api,
  isFtpSession: (id: string) => id.startsWith("ftp"),
  handleApiError: (error: unknown) => {
    throw error;
  },
}));

import {
  fingerprintOf,
  isSameFile,
  listUnfinishedUploads,
  deleteUnfinishedUpload,
  missingChunks,
  uploadResumable,
  wantsResume,
  withUploadSlot,
} from "@/features/file-manager/api/resumable-upload";
import type { TransferSpeed } from "@/features/file-manager/lib/transfer-speed";

type Put = (url: string, body: Blob, config: PutConfig) => Promise<unknown>;
interface PutConfig {
  params: { offset: number; lease: string; transfer?: string };
  signal: AbortSignal;
  onUploadProgress: (event: { loaded: number }) => void;
}

const failure = (status?: number, data: object = {}) =>
  Object.assign(new Error("request failed"), {
    response: status === undefined ? undefined : { status, data },
  });

/** A server that keeps what it was sent, like the real one. */
class Host {
  bytes = new Uint8Array(0);
  has: [number, number][] = [];
  starts = 0;
  lease = "";
  finished = false;
  deleted: string[] = [];
  /** Runs before a chunk counts. Throw to fail it. */
  beforeChunk: (offset: number, body: Blob) => void | Promise<void> = () => {};
  beforeStart: () => void = () => {};
  afterFinish: () => void = () => {};
  resumable = true;
  most = 0;
  busy = 0;

  constructor(private readonly size: number) {
    this.bytes = new Uint8Array(size);
    m.api.post.mockImplementation(async (url: string, body: never) => {
      if (url === "/uploads/start") return this.start();
      return this.finish(body);
    });
    m.api.put.mockImplementation(((_url, body, config) =>
      this.chunk(body, config)) as Put);
    m.api.delete.mockImplementation(async (url: string) => {
      this.deleted.push(url);
      return { data: {} };
    });
  }

  offset() {
    let at = 0;
    for (const [from, to] of [...this.has].sort((a, b) => a[0] - b[0]))
      if (from <= at) at = Math.max(at, to);
    return at;
  }

  private start() {
    this.beforeStart();
    this.starts += 1;
    if (!this.resumable) return { data: { resumable: false } };
    this.lease = `lease-${this.starts}`;
    return {
      data: {
        resumable: true,
        id: "up-1",
        lease: this.lease,
        chunkBytes: 8 * MB,
        offset: this.offset(),
        received: [...this.has].sort((a, b) => a[0] - b[0]),
      },
    };
  }

  private async chunk(
    body: Blob,
    { params, signal, onUploadProgress }: PutConfig,
  ) {
    this.busy += 1;
    this.most = Math.max(this.most, this.busy);
    try {
      onUploadProgress({ loaded: body.size });
      await this.beforeChunk(params.offset, body);
      if (signal.aborted) throw failure();
      if (params.lease !== this.lease) throw failure(409, { code: "taken" });
      this.bytes.set(new Uint8Array(await body.arrayBuffer()), params.offset);
      this.has.push([params.offset, params.offset + body.size]);
      return { data: { offset: this.offset() } };
    } finally {
      this.busy -= 1;
    }
  }

  private finish(_body: unknown) {
    if (!this.finished && this.offset() !== this.size)
      throw failure(409, { code: "resume" });
    this.finished = true;
    this.afterFinish();
    return { data: {} };
  }
}

function fileOf(size: number, name = "big.iso"): File {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 997) bytes[i] = (i * 31) % 251;
  return new File([bytes], name, { lastModified: 1_700_000_000_000 });
}

const run = (file: File, more: object = {}) =>
  uploadResumable({
    sessionId: "ssh-1",
    directory: "/data",
    name: file.name,
    file,
    overwrite: false,
    ...more,
  });

const same = async (host: Host, file: File) =>
  Buffer.from(host.bytes).equals(Buffer.from(await file.arrayBuffer()));

/** Lets the waits between tries pass at once. */
async function settle<T>(work: Promise<T>): Promise<T> {
  let over = false;
  const end = () => (over = true);
  work.then(end, end);
  while (!over) await vi.advanceTimersByTimeAsync(1000);
  return work;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

describe("missingChunks", () => {
  it.each([
    [
      10,
      [],
      4,
      [
        [0, 4],
        [4, 8],
        [8, 10],
      ],
    ],
    [10, [[0, 10]], 4, []],
    [
      10,
      [[0, 3]],
      4,
      [
        [3, 7],
        [7, 10],
      ],
    ],
    [
      10,
      [
        [2, 4],
        [6, 8],
      ],
      4,
      [
        [0, 2],
        [4, 6],
        [8, 10],
      ],
    ],
  ] as [number, [number, number][], number, number[][]][])(
    "%i bytes with %j",
    (total, received, size, expected) => {
      expect(
        missingChunks(total, received, size).map(({ from, to }) => [from, to]),
      ).toEqual(expected);
    },
  );
});

describe("which uploads can go on", () => {
  it("takes big files on SSH hosts only", () => {
    expect(wantsResume("ssh-1", 16 * MB)).toBe(true);
    expect(wantsResume("ssh-1", 16 * MB - 1)).toBe(false);
    expect(wantsResume("ftp-1", 100 * MB)).toBe(false);
  });

  it("knows a file again by its name, size, time and both ends", async () => {
    const file = fileOf(3 * MB);
    const upload = {
      id: "up-1",
      directory: "/data",
      name: file.name,
      size: file.size,
      modified: file.lastModified,
      fingerprint: await fingerprintOf(file),
      sent: 0,
      updatedAt: "",
    };
    expect(upload.fingerprint).toMatch(/^[0-9a-f]{32}$/);
    expect(await isSameFile(fileOf(3 * MB), upload)).toBe(true);
    expect(await isSameFile(fileOf(3 * MB, "x.iso"), upload)).toBe(false);
    expect(await isSameFile(fileOf(3 * MB + 1), upload)).toBe(false);
    const bytes = new Uint8Array(await file.arrayBuffer());
    bytes[bytes.length - 1] ^= 1;
    const changed = new File([bytes], file.name, {
      lastModified: file.lastModified,
    });
    expect(await isSameFile(changed, upload)).toBe(false);
  });
});

describe("uploadResumable", () => {
  it("sends all chunks, two at once so the app keeps free connections, and reports progress", async () => {
    const file = fileOf(50 * MB);
    const host = new Host(file.size);
    const seen: number[] = [];
    host.beforeChunk = () => new Promise((resolve) => setTimeout(resolve, 10));
    const speed = { id: "transfer-1" } as TransferSpeed;
    expect(
      await settle(
        run(file, { onProgress: (n: number) => seen.push(n), speed }),
      ),
    ).toBe(true);
    expect(await same(host, file)).toBe(true);
    expect(host.most).toBe(2);
    expect(seen.at(-1)).toBe(file.size);
    expect(m.api.put.mock.calls[0][2].params.transfer).toBe("transfer-1");
  });

  it("goes on after a drop and sends only what is missing", async () => {
    const file = fileOf(40 * MB);
    const host = new Host(file.size);
    let left = 3;
    host.beforeChunk = () => {
      if (left-- <= 0) throw failure();
    };
    const tellAgain = vi.fn(async () => {});
    const reconnect = vi.fn(async () => {
      left = Infinity;
    });
    const speed = { id: "transfer-1", tellAgain } as unknown as TransferSpeed;
    expect(await settle(run(file, { reconnect, speed }))).toBe(true);
    expect(await same(host, file)).toBe(true);
    expect(host.starts).toBe(2);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(tellAgain).toHaveBeenCalledTimes(1);
    const total = host.has.reduce((sum, [from, to]) => sum + to - from, 0);
    expect(total).toBe(file.size);
  });

  it("brings a lost SSH session back", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    let lost = true;
    host.beforeStart = () => {
      if (lost) throw failure(400, { disconnected: true });
    };
    const reconnect = async () => {
      lost = false;
    };
    expect(await settle(run(file, { reconnect }))).toBe(true);
  });

  it("does not send the file again when only the last answer got lost", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    let lose = true;
    host.afterFinish = () => {
      if (!lose) return;
      lose = false;
      throw failure();
    };
    expect(await settle(run(file))).toBe(true);
    expect(host.starts).toBe(1);
  });

  it("asks where to go on when the server restarted before the end", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    let restarted = false;
    host.afterFinish = () => {
      if (restarted) return;
      restarted = true;
      host.finished = false;
      throw failure(409, { code: "resume" });
    };
    expect(await settle(run(file))).toBe(true);
    expect(host.starts).toBe(2);
  });

  it("uses smaller chunks behind a proxy with a small limit", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    host.beforeChunk = (_offset, body) => {
      if (body.size > MB) throw failure(413);
    };
    expect(await settle(run(file))).toBe(true);
    expect(await same(host, file)).toBe(true);
    expect(Math.max(...host.has.map(([from, to]) => to - from))).toBe(MB);
  });

  it("gives a silent request up and tries again", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    let silent = true;
    m.api.put.mockImplementationOnce(
      ((_url, _body, { signal }) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(failure())),
        )) as Put,
    );
    host.beforeChunk = () => {
      silent = false;
    };
    expect(await settle(run(file))).toBe(true);
    expect(silent).toBe(false);
    expect(host.starts).toBe(2);
  });

  it("stops after ten minutes without progress", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    host.beforeStart = () => {
      throw failure(502);
    };
    const from = Date.now();
    await expect(settle(run(file))).rejects.toThrow("request failed");
    expect(Date.now() - from).toBeGreaterThan(10 * 60_000);
    expect(Date.now() - from).toBeLessThan(12 * 60_000);
  });

  it.each([
    ["taken", 409],
    ["exists", 409],
    ["refused", 400],
  ])("gives up at once on %s", async (code, status) => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    host.beforeChunk = () => {
      throw failure(status, { code });
    };
    await expect(settle(run(file))).rejects.toThrow();
    expect(host.starts).toBe(1);
    expect(host.deleted).toEqual([]);
  });

  it("deletes what is on the host when stopped", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    const controller = new AbortController();
    host.beforeChunk = () => controller.abort();
    await expect(
      settle(run(file, { signal: controller.signal })),
    ).rejects.toThrow();
    expect(host.deleted).toEqual(["/uploads/up-1"]);
  });

  it("says when the host needs the whole file", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    host.resumable = false;
    expect(await settle(run(file))).toBe(false);
    expect(m.api.put).not.toHaveBeenCalled();
  });

  it("stops when the file can't be read any more", async () => {
    const file = fileOf(17 * MB);
    const host = new Host(file.size);
    host.beforeChunk = () => {
      vi.spyOn(file, "slice").mockReturnValue({
        arrayBuffer: () => Promise.reject(new Error("changed on disk")),
      } as never);
      throw failure();
    };
    await expect(settle(run(file))).rejects.toThrow("changed on disk");
  });
});

it("frees its slot when a request fails", async () => {
  const fail = () => Promise.reject(new Error("no"));
  for (let i = 0; i < 6; i++)
    await expect(withUploadSlot(fail)).rejects.toThrow("no");
  await expect(withUploadSlot(async () => 7)).resolves.toBe(7);
});

it("lists and deletes unfinished uploads", async () => {
  m.api.get.mockResolvedValue({ data: { uploads: [{ id: "a" }] } });
  expect(await listUnfinishedUploads("ssh-1")).toEqual([{ id: "a" }]);
  m.api.delete.mockResolvedValue({ data: {} });
  await deleteUnfinishedUpload("ssh-1", "a/b");
  expect(m.api.delete).toHaveBeenCalledWith("/uploads/a%2Fb", {
    params: { sessionId: "ssh-1" },
  });
});
