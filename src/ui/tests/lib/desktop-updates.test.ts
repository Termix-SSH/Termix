import { describe, expect, it } from "vitest";
import {
  downloadProgressParts,
  showsDownloadProgress,
  updateToastFor,
  type DesktopUpdateState,
} from "@/lib/desktop-updates";

function state(patch: Partial<DesktopUpdateState>): DesktopUpdateState {
  return {
    kind: "auto",
    mode: "prompt",
    currentVersion: "26.10.1",
    status: "available",
    version: "26.10.2",
    releaseUrl: null,
    progress: null,
    error: null,
    ...patch,
  };
}

describe("updateToastFor", () => {
  it("asks before downloading in ask first mode", () => {
    expect(updateToastFor(state({}))).toBe("prompt");
  });

  it("stays quiet while automatic mode downloads", () => {
    expect(updateToastFor(state({ mode: "automatic" }))).toBeNull();
    expect(
      updateToastFor(state({ mode: "automatic", status: "downloading" })),
    ).toBeNull();
  });

  it("offers a restart once downloaded", () => {
    expect(updateToastFor(state({ status: "downloaded" }))).toBe("ready");
    expect(
      updateToastFor(state({ mode: "automatic", status: "downloaded" })),
    ).toBe("ready");
  });

  it("links the release for installs that can not update", () => {
    expect(updateToastFor(state({ kind: "manual" }))).toBe("manual");
  });

  it("never toasts when updates are off", () => {
    expect(updateToastFor(state({ mode: "never" }))).toBeNull();
    expect(
      updateToastFor(state({ mode: "never", status: "downloaded" })),
    ).toBeNull();
    expect(updateToastFor(null)).toBeNull();
  });
});

describe("download progress", () => {
  it("shows progress only for downloads the user started", () => {
    expect(showsDownloadProgress(state({ status: "downloading" }))).toBe(true);
    expect(
      showsDownloadProgress(
        state({ status: "downloading", mode: "automatic" }),
      ),
    ).toBe(false);
    expect(showsDownloadProgress(state({}))).toBe(false);
    expect(showsDownloadProgress(null)).toBe(false);
  });

  it("formats percent, size and speed", () => {
    expect(
      downloadProgressParts(
        state({
          status: "downloading",
          progress: 99.6,
          transferred: 1536,
          total: 2_147_483_648,
          bytesPerSecond: 512,
        }),
      ),
    ).toEqual({
      percent: 100,
      size: { done: "1.5 KB", total: "2.0 GB" },
      speed: null,
    });
    expect(
      downloadProgressParts(state({ progress: null, bytesPerSecond: 0 })),
    ).toEqual({ percent: 0, size: null, speed: null });
  });
});
