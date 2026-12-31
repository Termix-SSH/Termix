/**
 * Brings files that were copied in the session to this computer, as one job
 * in the bottom bar. A browser can't put files on the clipboard, so there
 * they are a download. The desktop app can.
 */
import { jobsStore } from "@/jobs";
import { desktopBridge } from "@/lib/desktop-bridge";
import { saveFile } from "@/lib/save-file";
import type { CopiedFile, CopiedFiles } from "./session-clipboard.ts";

const ZIP_LIMIT = 1024 ** 3;
/** The desktop bridge takes 256 MB of base64 at once. */
const DESKTOP_LIMIT = 180 * 1024 * 1024;

const TEXT = "features.remote-desktop.remoteDesktop.clipboard";

export type ReadCopied = (
  position: number,
  onBytes: (count: number) => void,
  signal: AbortSignal,
) => Promise<Blob>;

export const fileCount = ({ files }: CopiedFiles) =>
  files.filter((file) => !file.directory).length;

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The name for all of them: their one folder, or a plain one. */
export function zipName(files: readonly CopiedFile[]): string {
  const tops = new Set(files.map(({ path }) => path.split("/")[0]));
  const [top] = tops;
  const isFolder = files.some(({ path }) => path.startsWith(`${top}/`));
  return `${tops.size === 1 && isFolder ? top : "files"}.zip`;
}

async function base64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** Puts them on this computer's clipboard. False when that isn't possible. */
async function putOnClipboard(
  read: readonly { file: CopiedFile; blob: Blob }[],
): Promise<boolean> {
  const bridge = desktopBridge();
  if (!bridge?.copyTempFiles) return false;
  const made = await bridge.createTempFolder({
    folderName: "files",
    files: await Promise.all(
      read.map(async ({ file, blob }) => ({
        relativePath: file.path,
        content: await base64(blob),
        encoding: "base64" as const,
      })),
    ),
  });
  if (!made.success || !made.tempId) return false;
  return (await bridge.copyTempFiles(made.tempId)).success;
}

/** Resolves to where they went, or null when it failed or was stopped. */
export async function bringCopiedFiles(
  copied: CopiedFiles,
  read: ReadCopied,
): Promise<"clipboard" | "download" | null> {
  const wanted = copied.files
    .map((file, position) => ({ file, position }))
    .filter(({ file }) => !file.directory);
  const total = wanted.reduce((sum, { file }) => sum + (file.size ?? 0), 0);
  const stop = new AbortController();
  const job = jobsStore().startLocal({
    kind: "remote-desktop-files",
    title:
      wanted.length === 1
        ? {
            key: `${TEXT}.jobOne`,
            params: { name: nameOf(wanted[0].file.path) },
          }
        : { key: `${TEXT}.job`, params: { count: wanted.length } },
    stop: () => stop.abort(),
  });
  if (wanted.length > 1 && total > ZIP_LIMIT) {
    job.fail({ key: `${TEXT}.tooLarge` });
    return null;
  }
  try {
    let done = 0;
    let shownAt = 0;
    const onBytes = (count: number) => {
      done += count;
      if (total === 0 || performance.now() - shownAt < 250) return;
      shownAt = performance.now();
      job.update({
        progress: { done: Math.min(done, total), total, unit: "bytes" },
      });
    };
    const files: { file: CopiedFile; blob: Blob }[] = [];
    for (const { file, position } of wanted) {
      files.push({ file, blob: await read(position, onBytes, stop.signal) });
    }
    if (done <= DESKTOP_LIMIT && (await putOnClipboard(files))) {
      job.done();
      return "clipboard";
    }
    if (files.length === 1) {
      saveFile(nameOf(files[0].file.path), files[0].blob);
    } else {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      for (const { file, blob } of files) {
        zip.file(
          file.path,
          blob,
          file.modified ? { date: new Date(file.modified) } : {},
        );
      }
      saveFile(
        zipName(copied.files),
        await zip.generateAsync({ type: "blob", streamFiles: true }),
      );
    }
    job.done();
    return "download";
  } catch (error) {
    if (stop.signal.aborted) job.stopped();
    else {
      console.error("[remote-desktop] reading copied files failed", error);
      job.fail({ key: `${TEXT}.failed` });
    }
    return null;
  }
}
