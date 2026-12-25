import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dockerfile = fs.readFileSync(
  path.resolve(import.meta.dirname, "../../../../docker/Dockerfile"),
  "utf8",
);
const steps = [
  ...dockerfile.matchAll(
    /^RUN (if \[ -n "\$SOURCE_DATE_EPOCH" \].*?; fi) &&/gm,
  ),
].map((match) => match[1]);

// date -d is GNU only, like in the image.
describe.runIf(process.platform === "linux")("Debian snapshot", () => {
  it("is set in every stage that installs packages", () => {
    expect(steps).toHaveLength(3);
  });

  it.each(steps)("reads a settled main archive, stage %#", (step) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-snapshot-"));
    try {
      const sources = path.join(dir, "debian.sources");
      fs.writeFileSync(
        sources,
        "URIs: http://deb.debian.org/debian\nURIs: http://deb.debian.org/debian-security\n",
      );
      const script = step
        .replaceAll("/etc/apt/sources.list.d/debian.sources", sources)
        .replaceAll("/tmp/debian.sources", path.join(dir, "copy"));
      execFileSync("sh", ["-c", script], {
        env: { ...process.env, SOURCE_DATE_EPOCH: "1798169586" },
      });
      expect(fs.readFileSync(sources, "utf8")).toBe(
        "URIs: http://snapshot.debian.org/archive/debian/20261224T213306Z\n" +
          "URIs: http://snapshot.debian.org/archive/debian-security/20261225T033306Z\n",
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
