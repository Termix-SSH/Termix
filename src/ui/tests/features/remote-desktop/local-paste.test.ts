import { afterEach, describe, expect, it, vi } from "vitest";
import {
  filesMark,
  NOTHING,
  readPicture,
  readTransfer,
} from "@/features/remote-desktop/local-paste";

const transfer = (patch: object, text = "") =>
  ({ getData: () => text, files: [], items: [], ...patch }) as never;
const png = (name: string, lastModified = Date.now()) =>
  new File(["x"], name, { type: "image/png", lastModified });

/** An entry as a browser gives it, its folders read in parts. */
function entry(name: string, children?: object[]): object {
  if (!children) {
    return {
      name,
      isFile: true,
      file: (done: (file: File) => void) => done(new File([name], name)),
    };
  }
  return {
    name,
    isFile: false,
    createReader: () => {
      const parts = [...children.map((child) => [child]), []];
      return {
        readEntries: (done: (some: object[]) => void) => done(parts.shift()!),
      };
    },
  };
}
const item = (each: object) => ({
  kind: "file",
  webkitGetAsEntry: () => each,
});

describe("what a paste brings", () => {
  it("is text, or nothing", () => {
    expect(readTransfer(null)).toEqual(NOTHING);
    expect(readTransfer(transfer({}, "hi"))).toEqual({
      ...NOTHING,
      text: "hi",
    });
  });

  it("is a picture when the browser made the file up", () => {
    const copied = png("image.png");
    expect(readTransfer(transfer({ files: [copied] }))).toMatchObject({
      picture: copied,
      files: null,
    });
    for (const [data, isDrop] of [
      [[png("holiday.png")], false],
      [[png("image.png", 1000)], false],
      [[png("image.png"), png("image.png")], false],
      [[png("image.png")], true],
    ] as const) {
      const paste = readTransfer(transfer({ files: data }), isDrop);
      expect(paste.picture).toBeNull();
      expect(paste.files).not.toBeNull();
    }
  });

  it("is files with their folders", async () => {
    const paste = readTransfer(
      transfer({
        files: [new File([""], "top"), new File([""], "b.txt")],
        items: [
          { kind: "string" },
          item(entry("top", [entry("a.txt"), entry("sub", [entry("c.txt")])])),
          item(entry("b.txt")),
        ],
      }),
    );
    const files = await paste.files!();
    expect(files.map(({ path, file }) => [path, file?.name ?? null])).toEqual([
      ["top", null],
      ["top/a.txt", "a.txt"],
      ["top/sub", null],
      ["top/sub/c.txt", "c.txt"],
      ["b.txt", "b.txt"],
    ]);
  });

  it("is plain files where the browser has no entries", async () => {
    const file = new File(["a"], "a.txt");
    const paste = readTransfer(
      transfer({ files: [file], items: [{ kind: "file" }] }),
    );
    expect(await paste.files!()).toEqual([{ path: "a.txt", file }]);
  });

  it("stops walking a folder that is too full", async () => {
    const many = Array.from({ length: 900 }, (_, index) => entry(`${index}`));
    const paste = readTransfer(
      transfer({
        files: [new File([""], "top")],
        items: [item(entry("top", many))],
      }),
    );
    expect(await paste.files!()).toHaveLength(501);
  });
});

it("the same files have the same mark", () => {
  const one = { path: "a", file: new File(["a"], "a", { lastModified: 5 }) };
  const other = { path: "a", file: new File(["ab"], "a", { lastModified: 5 }) };
  expect(filesMark([one])).toBe(filesMark([{ ...one }]));
  expect(filesMark([one])).not.toBe(filesMark([other]));
  expect(filesMark([{ path: "d", file: null }])).toContain("d");
});

describe("a picture", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const close = vi.fn();
  const setup = (shade: number, made: Blob | null = new Blob(["made"])) => {
    vi.stubGlobal("createImageBitmap", async () => ({
      width: 30,
      height: 20,
      close,
    }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(8).fill(shade) }),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
      done(made),
    );
  };

  it("goes as it is when it's a PNG, anything else is made one", async () => {
    setup(100);
    const own = new Blob(["png"], { type: "image/png" });
    expect((await readPicture(own)).png).toBe(own);
    const jpeg = new Blob(["jpg"], { type: "image/jpeg" });
    expect(await (await readPicture(jpeg)).png.text()).toBe("made");
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("keeps its mark when a clipboard changed it a little", async () => {
    const blob = new Blob(["png"], { type: "image/png" });
    setup(100);
    const { mark } = await readPicture(blob);
    setup(101);
    expect((await readPicture(blob)).mark).toBe(mark);
    setup(200);
    expect((await readPicture(blob)).mark).not.toBe(mark);
  });

  it("fails when the browser can't draw it", async () => {
    setup(1, null);
    await expect(
      readPicture(new Blob(["x"], { type: "image/bmp" })),
    ).rejects.toThrow();
  });
});
