import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Fault = { rule: string; line: number; what: string };
const require = createRequire(import.meta.url);
const { scan, compare } = require("./check-ui-drift.cjs") as {
  scan: (roots: string[], base?: string) => Record<string, Fault[]>;
  compare: (
    byFile: Record<string, Fault[]>,
    allowlist: Record<string, Record<string, number>>,
  ) => {
    problems: string[];
    lowered: Record<string, Record<string, number>>;
  };
};

let root: string | null = null;

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = null;
});

function rulesIn(files: Record<string, string>): Record<string, string[]> {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ui-drift-"));
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  const found = scan([path.join(root, "src/ui")], root);
  return Object.fromEntries(
    Object.entries(found).map(([file, faults]) => [
      file,
      [...new Set(faults.map((fault) => fault.rule))].sort(),
    ]),
  );
}

const screen = (className: string) =>
  `export const A = () => <div className="${className}" />;\n`;

describe("check-ui-drift", () => {
  it.each([
    ["raw-color", screen("bg-red-500")],
    ["raw-color", `const c = "#ff8800";\n`],
    ["raw-color", screen("bg-content/50")],
    ["raw-color", `const c = "rgb(1, 2, 3)";\n`],
    ["raw-length", `const style = { width: "13px" };\n`],
    ["scale", screen("p-5")],
    ["scale", screen("text-sm")],
    ["scale", screen("rounded-lg")],
    ["arbitrary", screen("w-[var(--x)]")],
    ["uppercase", screen("uppercase")],
    ["motion", screen("transition-colors")],
    ["motion", screen("animate-in")],
    ["motion", screen("duration-200")],
    ["motion", `import { motion } from "framer-motion";\n`],
    ["lucide", `import { X } from "lucide-react";\n`],
    ["line", screen("border-b")],
    ["line", screen("bg-frame")],
  ])("fails a screen with %s: %s", (rule, source) => {
    const found = rulesIn({ "src/ui/settings/Screen.tsx": source });
    expect(found["src/ui/settings/Screen.tsx"]).toContain(rule);
  });

  it("reads arbitrary values and raw lengths together", () => {
    const found = rulesIn({ "src/ui/x/A.tsx": screen("w-[13px] bg-[#fff]") });
    expect(found["src/ui/x/A.tsx"]).toEqual([
      "arbitrary",
      "line",
      "raw-color",
      "raw-length",
    ]);
  });

  it("reads class variants and css files", () => {
    const found = rulesIn({
      "src/ui/x/A.tsx": screen("hover:transition-all dark:[&_svg]:uppercase"),
      "src/ui/x/b.css":
        ".a { transition: color 1s; color: #123456; padding: 3px; text-transform: uppercase; border-top: 1px solid red; }\n@keyframes k { to { opacity: 1; } }\n",
    });
    expect(found["src/ui/x/A.tsx"]).toEqual(["motion", "uppercase"]);
    expect(found["src/ui/x/b.css"]).toEqual([
      "line",
      "motion",
      "raw-color",
      "raw-length",
      "uppercase",
    ]);
  });

  it("passes token classes, layout values and the shared parts", () => {
    const found = rulesIn({
      "src/ui/x/A.tsx": screen(
        "flex h-row w-sidebar gap-2 p-3 px-6 text-small font-strong rounded-control inset-x-0 grid-cols-[auto_1fr] w-1/2 text-fg-dim max-h-[60vh] min-w-(--radix-popover-trigger-width)",
      ),
      "src/ui/components/pane.tsx": screen("line-t bg-content border-0"),
      "src/ui/plugin-host/icons.ts": `import { icons } from "lucide-react";\n`,
      "src/ui/theme/tokens.ts": `export const a = "#1e1f22 4px";\n`,
      "src/ui/x/data.ts": `if (kind === "shadow" || kind === "border") go();\nconst corner = "bottom-right";\nconst lang = "pt-BR";\nconst html = '<p class="py-3">';\n`,
      "src/ui/x/notes.ts": `// transition-colors and #fff in a comment\n/* p-5 */\nconst url = "https://x.test/#abc";\n`,
    });
    expect(found).toEqual({});
  });

  it("only lets the spinner move", () => {
    const found = rulesIn({
      "src/ui/components/spinner.tsx": screen("animate-spin"),
      "src/ui/components/button.tsx": screen("animate-spin"),
    });
    expect(found).toEqual({ "src/ui/components/button.tsx": ["motion"] });
  });

  it("keeps the allowlist shrinking only", () => {
    const fault = (rule: string): Fault => ({ rule, line: 1, what: "x" });
    const grew = compare(
      { "a.tsx": [fault("scale"), fault("scale")] },
      {
        "a.tsx": { scale: 1 },
      },
    );
    expect(grew.problems[0]).toContain("allowlist has 1");

    const fresh = compare({ "b.tsx": [fault("motion")] }, {});
    expect(fresh.problems).toHaveLength(1);

    const shrank = compare(
      { "a.tsx": [fault("scale")] },
      {
        "a.tsx": { scale: 3, motion: 2 },
      },
    );
    expect(shrank.problems.join("\n")).toContain("--update");
    expect(shrank.lowered).toEqual({ "a.tsx": { scale: 1 } });

    const clean = compare({}, { "a.tsx": { scale: 1 } });
    expect(clean.lowered).toEqual({});
  });

  it("passes on the real tree with its allowlist", () => {
    execFileSync(
      process.execPath,
      [path.join(__dirname, "check-ui-drift.cjs")],
      {
        cwd: path.join(__dirname, ".."),
        stdio: "pipe",
      },
    );
  });
});
