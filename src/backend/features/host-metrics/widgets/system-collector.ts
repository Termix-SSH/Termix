interface SystemFacts {
  hostname: string | null;
  kernel: string | null;
  os: string | null;
  arch?: string | null;
  platform?: "darwin" | "freebsd" | "windows";
}

/** Name, kernel and system from the sample's sections. */
export function readSystem(text: Record<string, string>): SystemFacts {
  const os = (text.OSNAME ?? "")
    .replace(/^PRETTY_NAME=/, "")
    .replace(/^(["'])(.*)\1$/, "$2");
  return {
    hostname: text.HOSTNAME || null,
    kernel: text.KERNEL || null,
    os: os || null,
  };
}
