import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  contentSearchWork,
  escapeGlob,
  nameSearchWork,
  SearchRecords,
  stoppableScript,
  windowsSearchScript,
  type SearchRecord,
} from "../../../features/file-manager/search-scripts.js";
import {
  dockerAvailable,
  local,
  runOn,
  startContainer,
  type Target,
} from "./script-runner.js";

const ROOT = "/tmp/termix-search-test";

const SETUP = `rm -rf ${ROOT}
mkdir -p '${ROOT}/sub dir/deeper' '${ROOT}/Needle folder'
printf 'first\\nhas a needle here\\nlast\\n' > '${ROOT}/sub dir/notes.txt'
printf 'NEEDLE in caps\\n' > "${ROOT}/sub dir/deeper/two
lines.txt"
printf 'needle\\n' > '${ROOT}/-needle starts with a dash'
printf 'needle\\000needle\\n' > '${ROOT}/blob.bin'
printf '*?[x]\\n' > '${ROOT}/glob [1].txt'
ln -s 'sub dir/notes.txt' '${ROOT}/needle.link'
ln -s /etc '${ROOT}/etc link'
i=0; while [ $i -lt 30 ]; do printf 'x %s\\n' $i; i=$((i+1)); done > '${ROOT}/many.txt'
`;

async function search(target: Target, work: string) {
  const records = new SearchRecords();
  const found: SearchRecord[] = [];
  const result = await runOn(target, stoppableScript(work), (chunk) => {
    records.push(chunk, (record) => found.push(record));
    return records.done;
  });
  return { found, done: records.done, ...result };
}

const names = (found: SearchRecord[]) =>
  found.map((r) => r.path.slice(ROOT.length + 1)).sort();

function suite(
  label: string,
  start: () => { target: Target; setup: () => void; stop: () => void },
) {
  describe(label, () => {
    let box: ReturnType<typeof start>;
    beforeAll(() => {
      box = start();
      box.setup();
    }, 180_000);
    afterAll(() => box?.stop());

    it("finds names in subfolders, whatever they hold", async () => {
      const { found, done } = await search(
        box.target,
        nameSearchWork(ROOT, "needle"),
      );
      expect(done).toBe(true);
      expect(names(found)).toEqual([
        "-needle starts with a dash",
        "Needle folder",
        "needle.link",
      ]);
      expect(found.map((r) => r.kind).sort()).toEqual([
        "directory",
        "file",
        "link",
      ]);
    }, 30_000);

    it("takes glob characters literally", async () => {
      const { found } = await search(box.target, nameSearchWork(ROOT, "[1]"));
      expect(names(found)).toEqual(["glob [1].txt"]);
    }, 30_000);

    it("finds text with its line, and skips binary files and links", async () => {
      const { found, done } = await search(
        box.target,
        contentSearchWork(ROOT, "needle"),
      );
      expect(done).toBe(true);
      expect(names(found)).toEqual([
        "-needle starts with a dash",
        "sub dir/deeper/two\nlines.txt",
        "sub dir/notes.txt",
      ]);
      const note = found.find((r) => r.path.endsWith("notes.txt"));
      expect(note).toMatchObject({ line: 2, text: "has a needle here" });
    }, 30_000);

    it("treats the text as plain text", async () => {
      const { found } = await search(
        box.target,
        contentSearchWork(ROOT, "*?[x]"),
      );
      expect(names(found)).toEqual(["glob [1].txt"]);
    }, 30_000);

    it("ends the search on the host when stdin closes", async () => {
      const work = `sleep 307\nprintf 'END\\0'`;
      const abort = new AbortController();
      const running = runOn(
        box.target,
        stoppableScript(work),
        () => false,
        abort.signal,
      );
      const sleeping = () => {
        const [program, args] = box.target.command([
          "-c",
          "if [ -r /proc/1/cmdline ]; then for f in /proc/[0-9]*/cmdline; do tr '\\000' ' ' < $f; echo; done 2>/dev/null; else ps -A -o command=; fi | grep -c '^sleep 307'",
        ]);
        try {
          return Number(execFileSync(program, args).toString().trim());
        } catch {
          // grep -c exits 1 when it counts none.
          return 0;
        }
      };
      await expect.poll(sleeping, { timeout: 10_000 }).toBeGreaterThan(0);
      abort.abort();
      await running;
      await expect.poll(sleeping, { timeout: 10_000 }).toBe(0);
    }, 40_000);
  });
}

describe.skipIf(process.platform === "win32")("search scripts", () => {
  suite(local.name, () => ({
    target: local,
    setup: () => void execFileSync("sh", { input: SETUP }),
    stop: () => void execFileSync("rm", ["-rf", ROOT]),
  }));
});

describe.skipIf(!dockerAvailable())("search scripts in containers", () => {
  for (const image of ["alpine:3", "debian:trixie-slim"]) {
    suite(image, () => {
      const box = startContainer(image);
      return {
        target: box.target,
        setup: () => void box.sh(SETUP),
        stop: box.stop,
      };
    });
  }
});

describe("search records", () => {
  it("reads records split anywhere", () => {
    const input = Buffer.from("d\0/a/b c\0m\0/a/x\ny\x0012:hi: there\r\0END\0");
    const records = new SearchRecords();
    const found: SearchRecord[] = [];
    for (let i = 0; i < input.length; i++) {
      records.push(input.subarray(i, i + 1), (r) => found.push(r));
    }
    expect(records.done).toBe(true);
    expect(found).toEqual([
      { kind: "directory", path: "/a/b c" },
      { kind: "match", path: "/a/x\ny", line: 12, text: "hi: there" },
    ]);
  });

  it("notices a refused sudo password", () => {
    const records = new SearchRecords();
    records.push(Buffer.from("SUDO\0"), () => {});
    expect(records.sudoRefused).toBe(true);
  });

  it("quotes for globs and PowerShell", () => {
    expect(escapeGlob("a*[b]?\\")).toBe("a\\*\\[b\\]\\?\\\\");
    const script = windowsSearchScript("C:\\it's", "o'k", "contents");
    expect(script).toContain("'C:\\it''s'");
    expect(script).toContain("$q = 'o''k'");
  });
});
