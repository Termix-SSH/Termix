/**
 * The folder, checksum and follow scripts with real tools: this machine's
 * (GNU on Linux, the BSD ones on macOS) and in containers (BusyBox, GNU).
 */
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checksumWork,
  parseChecksum,
} from "../../../features/file-manager/checksum.js";
import {
  followOutput,
  followWork,
} from "../../../features/file-manager/follow.js";
import { stoppableScript } from "../../../features/file-manager/search-scripts.js";
import {
  changeTreeWork,
  parseChangeLine,
  treeCountWork,
  treeProblem,
  withoutExecute,
  type ChangeLine,
  type TreeChange,
} from "../../../features/file-manager/tree-scripts.js";
import {
  dockerAvailable,
  local,
  runOn,
  startContainer,
  type Target,
} from "./script-runner.js";

interface Box {
  target: Target;
  /** Runs a command in the box and returns what it prints. */
  sh: (script: string) => string;
  stop: () => void;
}

const SETUP = (root: string) => `rm -rf ${root}
mkdir -p ${root}/tree/sub ${root}/outside
chmod 700 ${root}/outside ${root}/tree/sub
echo k > ${root}/outside/keep
echo p > '${root}/tree/sub/-plain file'
echo r > ${root}/tree/run.sh
chmod 600 ${root}/outside/keep '${root}/tree/sub/-plain file'
chmod 700 ${root}/tree/run.sh
ln -s ${root}/outside ${root}/tree/out
printf 'first\\n' > ${root}/app.log
printf 'hello' > ${root}/-sum
`;

const modeOf = (box: Box, file: string) =>
  box.sh(`stat -c %a '${file}' 2>/dev/null || stat -f %Lp '${file}'`).trim();

async function output(
  box: Box,
  work: string,
  stopWhen: (text: string) => boolean,
) {
  let text = "";
  await runOn(box.target, stoppableScript(work), (chunk) => {
    text += chunk.toString();
    return stopWhen(text);
  });
  return text;
}

async function change(box: Box, request: TreeChange) {
  // BSD tools stop reading options at the first word; this makes GNU do it too.
  const text = await output(
    box,
    `export POSIXLY_CORRECT=1\n${changeTreeWork(request)}`,
    (t) => /(^|\n)(END|LINK|DENIED|MISSING|SYSTEM .*)\n/.test(t),
  );
  return text
    .split("\n")
    .map(parseChangeLine)
    .filter((line): line is ChangeLine => line !== null);
}

const done = (lines: ChangeLine[]) =>
  lines.reduce((sum, l) => sum + (l.kind === "done" ? l.count : 0), 0);

function suite(label: string, root: string, start: () => Box) {
  describe(label, () => {
    let box: Box;
    beforeAll(() => {
      box = start();
      box.sh(SETUP(root));
    }, 180_000);
    afterAll(() => {
      box?.sh(`rm -rf ${root}`);
      box?.stop();
    });
    const tree = `${root}/tree`;

    it("counts without following links", async () => {
      const text = await output(box, treeCountWork(tree), (t) =>
        t.includes("\n"),
      );
      expect(parseChangeLine(text.split("\n")[0])).toEqual({
        kind: "count",
        folders: 2,
        files: 2,
        links: 1,
      });
    }, 30_000);

    it("changes modes, execute for folders and programs only", async () => {
      const lines = await change(box, {
        path: tree,
        recursive: true,
        items: "both",
        mode: "750",
        smartExecute: true,
      });
      expect(lines.filter((l) => l.kind === "error")).toEqual([]);
      expect(done(lines)).toBe(4);
      expect(modeOf(box, `${tree}/sub`)).toBe("750");
      expect(modeOf(box, `${tree}/sub/-plain file`)).toBe("640");
      expect(modeOf(box, `${tree}/run.sh`)).toBe("750");
      expect(modeOf(box, `${root}/outside`)).toBe("700");
      expect(modeOf(box, `${root}/outside/keep`)).toBe("600");
    }, 30_000);

    it("changes only files, then the group of everything", async () => {
      const files = await change(box, {
        path: tree,
        recursive: true,
        items: "files",
        mode: "600",
      });
      expect(done(files)).toBe(2);
      expect(modeOf(box, `${tree}/sub`)).toBe("750");
      expect(modeOf(box, `${tree}/run.sh`)).toBe("600");

      const group = box.sh("id -g").trim();
      const all = await change(box, {
        path: tree,
        recursive: true,
        items: "both",
        group,
      });
      expect(all.filter((l) => l.kind === "error")).toEqual([]);
      // Two folders, two files and the link itself.
      expect(done(all)).toBe(5);
    }, 30_000);

    it("needs the name of a system folder, and takes no link", async () => {
      const usr = await change(box, {
        path: "/usr",
        recursive: false,
        items: "both",
        mode: "755",
      });
      expect(usr).toEqual([{ kind: "system", path: expect.any(String) }]);
      const link = await change(box, {
        path: `${tree}/out`,
        recursive: true,
        items: "both",
        mode: "700",
      });
      expect(link).toEqual([{ kind: "link" }]);
    }, 30_000);

    it("works out checksums", async () => {
      for (const [algorithm, expected] of [
        [
          "sha256",
          "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
        ],
        ["sha1", "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d"],
        ["md5", "5d41402abc4b2a76b9719d911017c592"],
      ] as const) {
        const text = await output(
          box,
          checksumWork(`${root}/-sum`, algorithm),
          (t) => t.includes("END\n"),
        );
        expect(parseChecksum(text, algorithm)).toBe(expected);
      }
    }, 30_000);

    it("keeps following after the file is rotated", async () => {
      const log = `${root}/app.log`;
      let text = "";
      let step = 0;
      const read = followOutput(
        (status) => expect(status).toBe("ok"),
        (more) => (text += more),
      );
      await runOn(box.target, stoppableScript(followWork(log)), (chunk) => {
        read(chunk);
        if (step === 0 && text.includes("first")) {
          step = 1;
          box.sh(`mv ${log} ${log}.1; printf 'rotated\\n' > ${log}`);
        }
        return text.includes("rotated");
      });
      expect(text).toBe("first\nrotated\n");
    }, 40_000);
  });
}

describe.skipIf(process.platform === "win32")("host scripts", () => {
  // Under /tmp, so no folder above it needs its name typed.
  const root = `/tmp/termix-tree-test-${process.pid}`;
  suite(local.name, root, () => ({
    target: local,
    sh: (script) => execFileSync("sh", { input: script }).toString(),
    stop: () => {},
  }));
});

describe.skipIf(!dockerAvailable())("host scripts in containers", () => {
  for (const image of ["alpine:3", "debian:trixie-slim"]) {
    suite(image, "/tmp/termix-tree-test", () => startContainer(image));
  }
});

describe("folder change requests", () => {
  it("checks what was asked", () => {
    const good = { path: "/a", items: "both" as const, mode: "755" };
    expect(treeProblem(good)).toBeNull();
    expect(treeProblem({ ...good, owner: "www-data" })).toBeNull();
    expect(treeProblem({ ...good, owner: "DOMAIN\\user" })).toBeNull();
    for (const bad of [
      { ...good, path: "a" },
      { ...good, mode: "7777" },
      { ...good, owner: "-R" },
      { ...good, group: "a;b" },
      { ...good, items: "all" as never },
      { path: "/a", items: "both" as const },
    ]) {
      expect(treeProblem(bad)).not.toBeNull();
    }
  });

  it("takes execute away for files nobody may run", () => {
    expect(withoutExecute("751")).toBe("640");
  });
});
