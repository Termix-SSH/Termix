import { saveFile } from "@/lib/save-file";

/** The session's picture as it is, before any zoom of the page. */
export function pictureBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("No picture"))),
      "image/png",
    ),
  );
}

export function screenshotName(host: string, now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const stamp = [
    now.getFullYear(),
    two(now.getMonth() + 1),
    two(now.getDate()),
    two(now.getHours()),
    two(now.getMinutes()),
    two(now.getSeconds()),
  ].join("-");
  const name = host.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[-.]+/, "");
  return `${name || "session"}-${stamp}.png`;
}

export async function savePicture(
  canvas: HTMLCanvasElement,
  host: string,
): Promise<void> {
  saveFile(screenshotName(host), await pictureBlob(canvas));
}
