/**
 * The desktop app runs from app.asar, which only Electron can read. A file
 * another program opens is unpacked next to it. A macOS build for both chips
 * names its archives app-arm64.asar and app-x64.asar.
 */
export function onDisk(file: string): string {
  return file.replace(
    /app(-[a-z0-9]+)?\.asar(?!\.unpacked)/,
    "app$1.asar.unpacked",
  );
}
