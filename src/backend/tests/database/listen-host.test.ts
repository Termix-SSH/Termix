import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "tests" ? [] : sources(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("backend listeners", () => {
  it("bind only to loopback", () => {
    const calls = sources("src/backend").flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split("\n")
        .map((line, i, lines) => ({ line, before: lines[i - 1] ?? "" }))
        .filter(({ line }) => /\.listen\(/.test(line))
        .map(({ line, before }) => ({ file, line: line.trim(), before })),
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      // The sync feed subscribes an existing response to change events.
      if (call.line === "remove = await host.feed.listen(userId, res);")
        continue;
      // Audit forwarding listens to new log entries, not to a port.
      if (call.line.includes("forwarder.listen()")) continue;
      // Remote desktop opens wider only for an external guacd, tunnels bind what the user set.
      if (/listen-host-ok: \S/.test(call.before)) {
        expect(call.file).toMatch(/features[\\/](remote-desktop|tunnels)[\\/]/);
        continue;
      }
      expect(call.line, call.file).toMatch(/\.listen\([^,]+,\s*"127\.0\.0\.1"/);
    }
  });
});
