import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../../..");

/** Where tsc puts the recovery CLI, from the backend tsconfig. */
function builtCliPath(): string {
  const config = JSON.parse(
    fs.readFileSync(path.join(root, "tsconfig.node.json"), "utf8"),
  ) as { compilerOptions: { rootDir: string; outDir: string } };
  const { rootDir, outDir } = config.compilerOptions;
  const source = path.join(root, "src/backend/recovery/cli.ts");
  const relative = path.relative(path.join(root, rootDir), source);
  return path
    .join(outDir, relative)
    .replace(/\.ts$/, ".js")
    .split(path.sep)
    .join("/");
}

describe("recovery launchers", () => {
  it("npm run recover runs the built CLI", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(pkg.scripts.recover).toBe(`node ${builtCliPath()}`);
  });

  it("termix-recover in the image runs the built CLI", () => {
    const script = fs.readFileSync(
      path.join(root, "docker/termix-recover.sh"),
      "utf8",
    );
    const targets = [...script.matchAll(/node --disable-sigusr1 (\S+)/g)].map(
      (m) => m[1],
    );
    expect(targets.length).toBe(2);
    for (const target of targets) {
      expect(target).toBe(`/app/${builtCliPath()}`);
    }
  });
});
