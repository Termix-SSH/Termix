/** Splits "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp" and drops repeats. */

export function portList(ports: string): string[] {
  const seen = new Set<string>();
  for (const part of ports.split(",")) {
    const text = part.trim().replace(/^(?:0\.0\.0\.0|\[::\]):/, "");
    if (text) seen.add(text);
  }
  return [...seen];
}
