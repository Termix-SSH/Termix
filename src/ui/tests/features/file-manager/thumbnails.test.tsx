import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { FileManagerGrid } from "@/features/file-manager/FileManagerGrid";
import type { FileItem, SSHHost } from "@/features/file-manager/host-types";
import {
  MAX_THUMBNAIL_BYTES,
  THUMBNAIL_CACHE_LIMIT,
  THUMBNAIL_SETTLE_MS,
  cachedThumbnail,
  canThumbnail,
  clearThumbnails,
  queueThumbnail,
  shrinkPicture,
  storeThumbnail,
  thumbnailKey,
} from "@/features/file-manager/lib/thumbnails";
import {
  type ThumbnailSource,
  useThumbnails,
} from "@/features/file-manager/use-thumbnails";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  settings: { values: {} as Record<string, unknown>, loaded: true },
  jobs: [] as Array<{ kind: string; state: string }>,
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
  useSettings: () => mocks.settings,
}));
vi.mock("@/jobs", () => ({
  jobsStore: () => ({ subscribe: () => () => {}, list: () => mocks.jobs }),
}));
vi.mock("@/features/file-manager/api/client", () => ({
  getFileManagerApiForSession: () => ({ get: mocks.get }),
}));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 29,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 29,
        size: 29,
      })),
    scrollToIndex: vi.fn(),
    measureElement: () => {},
    measure: () => {},
  }),
}));

/** The header of a PNG with this many pixels. */
function png(width: number, height: number) {
  const raw = new Uint8Array(24);
  raw.set([0x89, 80, 78, 71]);
  const view = new DataView(raw.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return raw;
}
const answer = {
  data: {
    content: Buffer.from(png(10, 10)).toString("base64"),
    encoding: "base64",
  },
};

const picture = (name: string, more: Partial<FileItem> = {}): FileItem => ({
  name,
  path: `/pictures/${name}`,
  type: "file",
  size: 1000,
  modifiedTimestamp: 1,
  ...more,
});
const many = (count: number) =>
  Array.from({ length: count }, (_, i) => picture(`${i}.png`));

const source: ThumbnailSource = {
  sessionId: "7",
  hostKey: "7:sftp",
  paused: false,
};
const grid = (
  files: FileItem[],
  thumbnails: ThumbnailSource | null = source,
  viewMode: "grid" | "list" = "grid",
) => (
  <FileManagerGrid
    files={files}
    selectedFiles={[]}
    viewMode={viewMode}
    thumbnails={thumbnails ?? undefined}
    onFileOpen={vi.fn()}
    onSelectionChange={vi.fn()}
    onRefresh={vi.fn()}
  />
);

/** Lets the settle time pass and the reads answer. */
const settle = () =>
  act(() => vi.advanceTimersByTimeAsync(THUMBNAIL_SETTLE_MS));

const signals = () =>
  mocks.get.mock.calls.map((call) => call[1].signal as AbortSignal);
const paths = () => mocks.get.mock.calls.map((call) => call[1].params.path);

/** Reads that stay open until they are stopped. */
const hang = () =>
  mocks.get.mockImplementation(
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted"))),
      ),
  );

const onScreen = { value: true };

beforeEach(() => {
  vi.useFakeTimers();
  mocks.get.mockReset().mockResolvedValue(answer);
  mocks.settings = { values: { showThumbnails: true }, loaded: true };
  mocks.jobs = [];
  onScreen.value = true;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private report: (entries: unknown[]) => void) {}
      observe() {
        this.report([{ isIntersecting: onScreen.value }]);
      }
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 10, height: 10, close: vi.fn() })),
  );
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++made}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
    done(new Blob(["small"])),
  );
});

afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(0);
  clearThumbnails();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("which files get a thumbnail", () => {
  it("takes the five picture types up to 5 MB", () => {
    for (const name of ["a.png", "a.JPG", "a.jpeg", "a.gif", "a.webp", "a.bmp"])
      expect(canThumbnail(picture(name))).toBe(true);
    expect(canThumbnail(picture("a.png", { size: MAX_THUMBNAIL_BYTES }))).toBe(
      true,
    );
  });

  it("leaves out SVG, other files, links, big files and unknown sizes", () => {
    for (const file of [
      picture("a.svg"),
      picture("a.txt"),
      picture("a.png", { type: "link" }),
      picture("a.png", { type: "directory" }),
      picture("a.png", { size: MAX_THUMBNAIL_BYTES + 1 }),
      picture("a.png", { size: 0 }),
      picture("a.png", { size: undefined }),
    ])
      expect(canThumbnail(file)).toBe(false);
  });

  it("does not decode a picture with too many pixels", async () => {
    expect(await shrinkPicture(png(8000, 8000))).toBeNull();
    expect(createImageBitmap).not.toHaveBeenCalled();
    expect(await shrinkPicture(png(7000, 7000))).not.toBeNull();
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(Blob), {
      resizeWidth: 128,
      resizeQuality: "medium",
    });
  });
});

describe("the memory of small pictures", () => {
  it("has a new key when the file changes", () => {
    const key = thumbnailKey("7:sftp", picture("a.png"));
    expect(thumbnailKey("7:sftp", picture("a.png"))).toBe(key);
    for (const other of [
      thumbnailKey("8:sftp", picture("a.png")),
      thumbnailKey("7:sftp", picture("b.png")),
      thumbnailKey("7:sftp", picture("a.png", { size: 1001 })),
      thumbnailKey("7:sftp", picture("a.png", { modifiedTimestamp: 2 })),
    ])
      expect(other).not.toBe(key);
  });

  it("drops the oldest past the limit and frees its URL", () => {
    for (let i = 0; i < THUMBNAIL_CACHE_LIMIT; i++)
      storeThumbnail(`k${i}`, `blob:k${i}`);
    cachedThumbnail("k0");
    storeThumbnail("one more", "blob:more");
    expect(cachedThumbnail("k1")).toBeUndefined();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:k1");
    expect(cachedThumbnail("k0")).toBe("blob:k0");
  });

  it("is emptied on sign out", () => {
    storeThumbnail("k", "blob:k");
    window.dispatchEvent(new Event("termix:logout"));
    expect(cachedThumbnail("k")).toBeUndefined();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:k");
  });
});

describe("the queue", () => {
  it("runs two at a time and skips what was taken back", async () => {
    const started: number[] = [];
    const finish: Array<() => void> = [];
    const cancels = [0, 1, 2, 3].map((n) =>
      queueThumbnail(
        () =>
          new Promise<void>((resolve) => {
            started.push(n);
            finish.push(resolve);
          }),
      ),
    );
    expect(started).toEqual([0, 1]);
    cancels[2]();
    finish[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual([0, 1, 3]);
    finish.forEach((done) => done());
    await vi.advanceTimersByTimeAsync(0);
  });
});

describe("thumbnails in the grid", () => {
  it("shows them for pictures and icons for the rest, reading each once", async () => {
    const files = [picture("a.png"), picture("b.svg"), picture("c.txt")];
    const view = render(grid(files));
    await settle();
    expect(paths()).toEqual(["/pictures/a.png"]);
    expect(view.container.querySelectorAll("img")).toHaveLength(1);
    view.unmount();
    const again = render(grid(files));
    await settle();
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(again.container.querySelector("img")).toHaveAttribute(
      "src",
      "blob:1",
    );
  });

  it("stops reading when the folder is left", async () => {
    hang();
    const view = render(grid(many(6)));
    await settle();
    expect(mocks.get).toHaveBeenCalledTimes(2);
    view.rerender(grid([picture("other.txt")]));
    await settle();
    expect(signals().map((signal) => signal.aborted)).toEqual([true, true]);
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it("stops while paused and goes on after", async () => {
    hang();
    const files = many(4);
    const view = render(grid(files));
    await settle();
    view.rerender(grid(files, { ...source, paused: true }));
    await settle();
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(signals().every((signal) => signal.aborted)).toBe(true);
    view.rerender(grid(files));
    await settle();
    expect(mocks.get).toHaveBeenCalledTimes(4);
  });

  it("reads nothing that is not on screen", async () => {
    onScreen.value = false;
    render(grid(many(3)));
    await settle();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("reads nothing in the list view or without the setting", async () => {
    render(grid(many(3), source, "list"));
    await settle();
    cleanup();
    render(grid(many(3), null));
    await settle();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("keeps the icon after a failed read and tries again next time", async () => {
    mocks.get.mockRejectedValue(new Error("Permission denied"));
    const view = render(grid(many(1)));
    await settle();
    expect(view.container.querySelector("img")).toBeNull();
    view.unmount();
    mocks.get.mockResolvedValue(answer);
    const again = render(grid(many(1)));
    await settle();
    expect(again.container.querySelector("img")).not.toBeNull();
  });

  it("does not read a file that can't be shown twice", async () => {
    mocks.get.mockResolvedValue({
      data: { content: "not a picture", encoding: "utf8" },
    });
    render(grid(many(1)));
    await settle();
    cleanup();
    render(grid(many(1)));
    await settle();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });
});

describe("useThumbnails", () => {
  const input = {
    sessionId: "7",
    host: { id: 7 } as SSHHost,
    protocol: "sftp",
    isVisible: true,
    isLoading: false,
  };
  const current = (more: Partial<typeof input> = {}) =>
    renderHook(() => useThumbnails({ ...input, ...more })).result.current;

  it("is off until the setting is read and on", () => {
    expect(current()).toEqual(source);
    mocks.settings = { values: { showThumbnails: false }, loaded: true };
    expect(current()).toBeUndefined();
    mocks.settings = { values: {}, loaded: false };
    expect(current()).toBeUndefined();
  });

  it("waits for the list, the tab and transfers", () => {
    expect(current({ isLoading: true })?.paused).toBe(true);
    expect(current({ isVisible: false })?.paused).toBe(true);
    mocks.jobs = [{ kind: "file-upload", state: "running" }];
    expect(current()?.paused).toBe(true);
    mocks.jobs = [{ kind: "file-upload", state: "done" }];
    expect(current()?.paused).toBe(false);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    expect(current()?.paused).toBe(true);
  });
});
