import { saveFile } from "@/lib/save-file";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** `<host>-<date>-<time>.txt`, safe to save on any system. */
export function outputFileName(host: string, at: Date = new Date()): string {
  const safeHost =
    host
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^[-.]+|-+$/g, "") || "terminal";
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  return `${safeHost}-${date}-${time}.txt`;
}

export function downloadText(name: string, text: string): void {
  saveFile(name, new Blob([text], { type: "text/plain;charset=utf-8" }));
}
