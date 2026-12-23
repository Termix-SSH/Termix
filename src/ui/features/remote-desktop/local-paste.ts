/** What a paste or a drop on this computer brings: text, a picture, files. */

export interface LocalFile {
  /** Folders and name, split by slashes. */
  path: string;
  /** Null for a folder. */
  file: File | null;
}

export interface LocalPaste {
  text: string;
  picture: Blob | null;
  /** Lists the files, folders walked through. */
  files: (() => Promise<LocalFile[]>) | null;
}

export const NOTHING: LocalPaste = { text: "", picture: null, files: null };

/** One more than the engine takes, so it can say why it refused. */
const MAX_FILES = 501;
const FRESH_MS = 5000;

/**
 * A copied picture comes as a file too, made up by the browser just now.
 * One picked in a file manager has its own name and time.
 */
function isMadeUp(file: File, now = Date.now()): boolean {
  return (
    file.type.startsWith("image/") &&
    /^image\.\w+$/.test(file.name) &&
    Math.abs(now - file.lastModified) < FRESH_MS
  );
}

function readEntries(entry: FileSystemDirectoryEntry) {
  const reader = entry.createReader();
  return new Promise<FileSystemEntry[]>((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    // It hands them out in parts, an empty one is the end.
    const next = () =>
      reader.readEntries((some) => {
        all.push(...some);
        if (some.length === 0 || all.length > MAX_FILES) resolve(all);
        else next();
      }, reject);
    next();
  });
}

async function walk(
  entry: FileSystemEntry,
  parent: string,
  found: LocalFile[],
): Promise<void> {
  if (found.length >= MAX_FILES) return;
  const path = parent ? `${parent}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    found.push({ path, file });
    return;
  }
  found.push({ path, file: null });
  for (const child of await readEntries(entry as FileSystemDirectoryEntry)) {
    await walk(child, path, found);
  }
}

/**
 * Call it inside the event: the browser empties the data right after. What
 * is dropped is always a file.
 */
export function readTransfer(
  data: DataTransfer | null,
  isDrop = false,
): LocalPaste {
  if (!data) return NOTHING;
  const text = data.getData("text/plain") ?? "";
  const plain = Array.from(data.files ?? []);
  if (plain.length === 0) return { ...NOTHING, text };
  if (!isDrop && plain.length === 1 && isMadeUp(plain[0])) {
    return { text, picture: plain[0], files: null };
  }
  const entries = Array.from(data.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry?.() ?? null)
    .filter((entry) => entry !== null);
  return {
    text,
    picture: null,
    files: async () => {
      if (entries.length !== plain.length) {
        return plain.map((file) => ({ path: file.name, file }));
      }
      const found: LocalFile[] = [];
      for (const entry of entries) await walk(entry, "", found);
      return found;
    },
  };
}

/** Tells one set of files from another, so the same one isn't sent twice. */
export function filesMark(files: readonly LocalFile[]): string {
  return `files:${files
    .map(({ path, file }) => `${path}|${file?.size}|${file?.lastModified}`)
    .join("\n")}`;
}

const MARK_SIDE = 16;

/**
 * The picture as PNG, and a mark that stays the same when a clipboard wrote
 * it again in its own way.
 */
export async function readPicture(
  picture: Blob,
): Promise<{ png: Blob; mark: string }> {
  const bitmap = await createImageBitmap(picture);
  try {
    const canvas = document.createElement("canvas");
    const draw = (width: number, height: number) => {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(bitmap, 0, 0, width, height);
      return context;
    };
    const small = draw(MARK_SIDE, MARK_SIDE).getImageData(
      0,
      0,
      MARK_SIDE,
      MARK_SIDE,
    ).data;
    // Rounded, since browsers may differ by a step or two.
    const mark = `picture:${bitmap.width}x${bitmap.height}:${Array.from(
      small,
      (value) => (value >> 4).toString(16),
    ).join("")}`;
    if (picture.type === "image/png") return { png: picture, mark };
    draw(bitmap.width, bitmap.height);
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("No picture"))),
        "image/png",
      ),
    );
    return { png, mark };
  } finally {
    bitmap.close();
  }
}
