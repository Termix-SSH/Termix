import { describe, expect, it } from "vitest";
import { createRequire } from "module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { latestDevBranch, lineOlderThan } = require("./latest-dev-branch.cjs");
const { floatingTags } = require("./docker-tags.cjs");

const root = path.resolve(__dirname, "..");
const workflow = (name: string) =>
  fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8");

describe("release workflow", () => {
  it("marks an older line than the newest stable as maintenance", () => {
    expect(lineOlderThan("26.12.3", "v27.1.0")).toBe(true);
    expect(lineOlderThan("27.1.0", "v26.12.2")).toBe(false);
    expect(lineOlderThan("27.1.1", "v27.1.0")).toBe(false);
    const text = workflow("release.yml");
    expect(text).toContain("lineOlderThan");
    expect(text).toContain("line: ${{ steps.info.outputs.line || 'current' }}");
  });

  it("keeps maintenance releases off main, latest and the stores", () => {
    const text = workflow("release.yml");
    for (const job of [
      "sync-main",
      "flatpak-deploy",
      "electron-submit",
      "cask-commit-back",
      "prune-betas",
      "docs-merge",
      "docs-refresh",
    ]) {
      const start = text.indexOf(`\n  ${job}:\n`);
      const block = text.slice(
        start,
        text.indexOf("\n    steps:", start) + 1 || undefined,
      );
      expect(block, job).toContain("needs.prep.outputs.line == 'current'");
    }
    expect(text).toContain('if [ "$LINE" = "maintenance" ]');
    expect(text).toContain('[ "$LINE" = "current" ]; then LATEST=true');
    expect(text).toContain("'Maintenance'");
    expect(floatingTags("Maintenance", "26.12.2")).not.toContain("latest");
  });

  it("publishes only after a restore of the new image", () => {
    const text = workflow("release.yml");
    expect(text).toContain("uses: ./.github/workflows/restore-check.yml");
    const publish = text.slice(text.indexOf("\n  publish:\n"));
    expect(publish).toContain("needs.restore-check.result == 'success'");
  });

  it("gives its own commits the titles the release gate knows", () => {
    const text = workflow("release.yml");
    expect(text).toContain("chore: update translations and plugin pins");
    expect(text).toContain("chore: lint, format, and bump version to ");
  });

  it("keeps the release gate", () => {
    const text = workflow("release.yml");
    expect(text).toContain(
      "Termix-Registry/.github/workflows/release-gate.yml@main",
    );
    expect(text).toContain("lab-override");
  });
});

describe("beta schedule", () => {
  it("starts a beta every Tuesday from the newest unreleased dev branch", () => {
    const text = workflow("beta-schedule.yml");
    expect(text).toContain('cron: "0 15 * * 2"');
    expect(text).toContain("latest-dev-branch.cjs");
    expect(text).toContain("-f channel=Beta");
    expect(
      latestDevBranch(["dev-26.12.2", "dev-27.2.0"], { stable: "27.1.0" }),
    ).toBe("dev-27.2.0");
  });
});
