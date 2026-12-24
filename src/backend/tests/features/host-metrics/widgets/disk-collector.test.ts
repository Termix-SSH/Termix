import { describe, it, expect } from "vitest";
import {
  parseDarwinMountTypes,
  applyDefaultMount,
} from "../../../../features/host-metrics/widgets/disk-collector.js";

// The Linux df parsing is tested in the SDK, where it lives now.

const DARWIN_MOUNT_OUTPUT =
  "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)\n" +
  "devfs on /dev (devfs, local, nobrowse)\n" +
  "/dev/disk3s6 on /System/Volumes/VM (apfs, local, noexec, journaled, noatime, nobrowse)\n" +
  "/dev/disk3s2 on /System/Volumes/Preboot (apfs, local, journaled, nobrowse)\n" +
  "/dev/disk3s4 on /System/Volumes/Update (apfs, local, journaled, nobrowse)\n" +
  "/dev/disk1s2 on /System/Volumes/xarts (apfs, local, noexec, journaled, noatime, nobrowse)\n" +
  "/dev/disk1s1 on /System/Volumes/iSCPreboot (apfs, local, journaled, nobrowse)\n" +
  "/dev/disk1s3 on /System/Volumes/Hardware (apfs, local, journaled, nobrowse)\n" +
  "/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse)\n" +
  "map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)\n";

describe("parseDarwinMountTypes", () => {
  it("maps each mount point to its filesystem type", () => {
    const map = parseDarwinMountTypes(DARWIN_MOUNT_OUTPUT);
    expect(map.get("/")).toBe("apfs");
    expect(map.get("/dev")).toBe("devfs");
    expect(map.get("/System/Volumes/Data/home")).toBe("autofs");
  });
});

describe("applyDefaultMount", () => {
  const fs = (mount: string, percent: number) => ({
    filesystem: mount,
    type: "ext4",
    mount,
    percent,
    usedHuman: `${percent}G`,
    totalHuman: "100G",
    availableHuman: `${100 - percent}G`,
    usedBytes: percent,
    totalBytes: 100,
    availableBytes: 100 - percent,
  });
  const metrics = {
    percent: 94,
    usedHuman: "94G",
    totalHuman: "100G",
    availableHuman: "6G",
    mount: "/mnt/ext",
    filesystems: [fs("/mnt/ext", 94), fs("/share/data", 23)],
  };

  it("makes the chosen mount the primary one", () => {
    const result = applyDefaultMount(metrics, "/share/data");
    expect(result.mount).toBe("/share/data");
    expect(result.percent).toBe(23);
    expect(result.filesystems).toHaveLength(2);
  });

  it("keeps the picked mount when the chosen one is gone or empty", () => {
    expect(applyDefaultMount(metrics, "/missing").mount).toBe("/mnt/ext");
    expect(applyDefaultMount(metrics, "  ").mount).toBe("/mnt/ext");
    expect(applyDefaultMount(metrics, null).mount).toBe("/mnt/ext");
  });
});
