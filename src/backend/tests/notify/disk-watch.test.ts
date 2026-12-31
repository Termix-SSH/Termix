import fs from "fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendCoreAlert = vi.fn();
const settings = new Map<string, string>();

vi.mock("../../notify/core-notify.js", () => ({
  sendCoreAlert: (...args: unknown[]) => sendCoreAlert(...args),
}));
vi.mock("../../database/repositories/factory.js", () => ({
  getCurrentSettingValue: (key: string) => settings.get(key) ?? null,
  createCurrentSettingsRepository: () => ({
    set: async (key: string, value: string) => void settings.set(key, value),
  }),
}));

import {
  checkDiskSpace,
  diskLevel,
  readDiskSpace,
  resetDiskWatchForTests,
} from "../../notify/disk-watch.js";

const GB = 1024 ** 3;

/** A 1000 GB disk with this many GB free. */
function disk(freeGb: number) {
  vi.spyOn(fs.promises, "statfs").mockResolvedValue({
    bsize: 4096,
    blocks: (1000 * GB) / 4096,
    bfree: (freeGb * GB) / 4096,
    bavail: (freeGb * GB) / 4096,
  } as never);
}

const titles = () => sendCoreAlert.mock.calls.map((call) => call[0].title);

describe("disk space", () => {
  beforeEach(() => {
    sendCoreAlert.mockReset();
    sendCoreAlert.mockResolvedValue(1);
    settings.clear();
    resetDiskWatchForTests();
    delete process.env.ELECTRON_EMBEDDED;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.ELECTRON_EMBEDDED;
  });

  it("is low under 10 percent or 1 GB and full under 3 percent", () => {
    expect(diskLevel(200 * GB, 1000 * GB, false)).toBe("ok");
    expect(diskLevel(99 * GB, 1000 * GB, false)).toBe("low");
    expect(diskLevel(0.9 * GB, 4 * GB, false)).toBe("low");
    expect(diskLevel(29 * GB, 1000 * GB, false)).toBe("full");
  });

  it("only speaks up on the desktop when the disk is truly almost full", () => {
    expect(diskLevel(20 * GB, 1000 * GB, true)).toBe("ok");
    expect(diskLevel(0.5 * GB, 1000 * GB, true)).toBe("full");
  });

  it("reads the free space of a real folder", async () => {
    const space = await readDiskSpace(process.cwd());
    expect(space?.totalBytes).toBeGreaterThan(0);
    expect(space?.freeBytes).toBeLessThanOrEqual(space!.totalBytes);
  });

  it("alerts admins once per level", async () => {
    disk(50);
    await checkDiskSpace();
    await checkDiskSpace();
    expect(titles()).toEqual(["The server is low on disk space"]);
    expect(sendCoreAlert.mock.calls[0][0]).toMatchObject({
      severity: "warning",
      audience: "admins",
    });

    disk(20);
    await checkDiskSpace();
    await checkDiskSpace();
    expect(titles()).toEqual([
      "The server is low on disk space",
      "The server's disk is almost full",
    ]);
    expect(sendCoreAlert.mock.calls[1][0].severity).toBe("critical");
  });

  it("keeps trying until there is an admin to tell", async () => {
    sendCoreAlert.mockResolvedValueOnce(0);
    disk(50);
    await checkDiskSpace();
    await checkDiskSpace();
    await checkDiskSpace();
    expect(sendCoreAlert).toHaveBeenCalledTimes(2);
  });

  it("does not repeat after a restart", async () => {
    disk(50);
    await checkDiskSpace();
    resetDiskWatchForTests();
    await checkDiskSpace();
    expect(sendCoreAlert).toHaveBeenCalledTimes(1);
  });

  it("stays quiet at the limit and says when space is back", async () => {
    disk(99);
    await checkDiskSpace();
    disk(101);
    await checkDiskSpace();
    disk(99);
    await checkDiskSpace();
    expect(sendCoreAlert).toHaveBeenCalledTimes(1);

    disk(300);
    await checkDiskSpace();
    expect(titles()[1]).toBe("The server has disk space again");
    disk(50);
    await checkDiskSpace();
    expect(titles()[2]).toBe("The server is low on disk space");
  });
});
