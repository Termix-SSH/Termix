import { describe, expect, it } from "vitest";
import {
  clockShift,
  copyBytes,
  deleteCount,
  deleteWarning,
  pairsToHash,
  planSync,
  samePlan,
  type SyncPlan,
} from "@/features/file-manager/sync/plan";
import type { SyncEntry, SyncTree } from "../../../../../types/folder-sync.js";

const T = Date.UTC(2026, 11, 1, 12);
const HOUR = 3_600_000;

type Spec = Record<string, number | string | [number, number]>;

/** 5 is a file of 5 bytes, [5, T] one with a time, and words are the rest. */
function tree(spec: Spec, side: Partial<SyncTree> = {}): SyncTree {
  const entries = Object.entries(spec).map(([path, value]): SyncEntry => {
    if (typeof value === "string") {
      const [type, mark] = value.split(" ");
      return {
        path,
        type: type as SyncEntry["type"],
        size: 0,
        modified: T,
        ...(mark ? { [mark]: true } : {}),
      };
    }
    const [size, modified] = Array.isArray(value) ? value : [value, T];
    return { path, type: "file", size, modified };
  });
  return { ignoreCase: false, windows: false, ...side, entries };
}

/** A plan in few words: + new, ~ changed, / folder, - extra, ! skipped. */
const short = (plan: SyncPlan) => [
  ...plan.folders.map((path) => `/${path}`),
  ...plan.copies.map(
    (c) =>
      `${c.replace ? "~" : "+"}${c.from === c.to ? c.to : `${c.from}>${c.to}`}${c.targetNewer ? " newer" : ""}`,
  ),
  ...plan.extras.map((e) => `-${e.path}${e.folder ? "/" : ""}`),
  ...plan.skipped.map((s) => `!${s.path} ${s.reason}`),
];

const MAC = { ignoreCase: true };
const WINDOWS = { ignoreCase: true, windows: true };

const cases: Array<[string, SyncTree, SyncTree, string[]]> = [
  ["two empty folders", tree({}), tree({}), []],
  ["a new file", tree({ a: 1 }), tree({}), ["+a"]],
  ["the same file", tree({ a: 1 }), tree({ a: 1 }), []],
  ["another size", tree({ a: 1 }), tree({ a: 2 }), ["~a"]],
  [
    "an older target",
    tree({ a: [1, T] }),
    tree({ a: [1, T - 60_000] }),
    ["~a"],
  ],
  [
    "a newer target",
    tree({ a: [1, T] }),
    tree({ a: [1, T + 60_000] }),
    ["~a newer"],
  ],
  [
    "a FAT time, two seconds off",
    tree({ a: [1, T + 1999] }),
    tree({ a: [1, T] }),
    [],
  ],
  [
    "three seconds off",
    tree({ a: [1, T + 3000] }),
    tree({ a: [1, T] }),
    ["~a"],
  ],
  [
    "whole seconds on the host",
    tree({ a: [1, T + 987.6] }),
    tree({ a: 1 }),
    [],
  ],
  ["an extra file", tree({ a: 1 }), tree({ a: 1, b: 2 }), ["-b"]],
  [
    "an extra folder, as one",
    tree({}),
    tree({ d: "folder", "d/a": 1, "d/e": "folder", "d/e/b": 2 }),
    ["-d/"],
  ],
  [
    "an extra folder with something to keep",
    tree({}),
    tree({ d: "folder", "d/a": 1, "d/l": "link", "d/e": "folder" }),
    ["-d/a", "-d/e/", "!d/l link"],
  ],
  [
    "a new folder tree",
    tree({ d: "folder", "d/e": "folder", "d/e/a": 1, "d/b": 1 }),
    tree({}),
    ["/d", "/d/e", "+d/b", "+d/e/a"],
  ],
  ["an empty folder", tree({ d: "folder" }), tree({}), ["/d"]],
  ["a link in the source", tree({ l: "link" }), tree({}), ["!l link"]],
  [
    "a link in the source that is a file there",
    tree({ l: "link" }),
    tree({ l: 5 }),
    ["!l link"],
  ],
  [
    "a link on the target where a folder should go",
    tree({ d: "folder", "d/a": 1 }),
    tree({ d: "link" }),
    ["!d link"],
  ],
  [
    "a link on the target where a file should go",
    tree({ a: 1 }),
    tree({ a: "link" }),
    ["!a link"],
  ],
  ["a socket", tree({ s: "other" }), tree({}), ["!s special"]],
  [
    "ignored on both sides",
    tree({ "a.log": "file ignored" }),
    tree({ "b.log": "file ignored" }),
    ["!a.log ignored", "!b.log ignored"],
  ],
  [
    "a folder that could not be read keeps what the target has",
    {
      ...tree({ d: "folder" }),
      entries: [
        ...tree({ d: "folder" }).entries,
        ...tree({ d: "folder unread" }).entries,
      ],
    },
    tree({ d: "folder", "d/a": 1 }),
    ["!d unread"],
  ],
  [
    "an extra folder that could not be read",
    tree({}),
    {
      ...tree({}),
      entries: [
        ...tree({ d: "folder" }).entries,
        ...tree({ d: "folder unread" }).entries,
      ],
    },
    ["!d unread"],
  ],
  [
    "a file where a folder is",
    tree({ a: 1 }),
    tree({ a: "folder", "a/b": 1 }),
    ["!a typeClash"],
  ],
  [
    "a folder where a file is",
    tree({ a: "folder", "a/b": 1 }),
    tree({ a: 1 }),
    ["!a typeClash"],
  ],
  [
    "case only names between two Linux folders",
    tree({ README: 1, readme: 1 }),
    tree({}),
    ["+README", "+readme"],
  ],
  [
    "case only names to a Mac",
    tree({ README: 1, readme: 2, other: 1 }),
    tree({}, MAC),
    ["+other", "!README sameName", "!readme sameName"],
  ],
  [
    "case only folders to Windows",
    tree({ Src: "folder", "Src/a": 1, src: "folder", "src/b": 1 }),
    tree({ src: "folder", "src/c": 1 }, WINDOWS),
    ["!Src sameName", "!src sameName"],
  ],
  [
    "another spelling on Windows keeps its name",
    tree({ Docs: "folder", "Docs/New.txt": 3, "Docs/A.txt": 2 }),
    tree({ docs: "folder", "docs/a.txt": 1 }, WINDOWS),
    ["~Docs/A.txt>docs/a.txt", "+Docs/New.txt>docs/New.txt"],
  ],
  [
    "another spelling on Linux is another file",
    tree({ "A.txt": 1 }),
    tree({ "a.txt": 1 }),
    ["+A.txt", "-a.txt"],
  ],
  [
    "one accent written two ways",
    tree({ "caf\u00e9": 1 }),
    tree({ "cafe\u0301": 1 }),
    [],
  ],
  [
    "names Windows does not allow",
    tree({
      "a:b": 1,
      CON: 1,
      "nul.txt": 1,
      "dot.": 1,
      "q?": 1,
      "x\\..\\y": 1,
      fine: 1,
    }),
    tree({}, WINDOWS),
    [
      "+fine",
      "!CON badName",
      "!a:b badName",
      "!dot. badName",
      "!nul.txt badName",
      "!q? badName",
      "!x\\..\\y badName",
    ],
  ],
  [
    "a folder Windows does not allow takes its files along",
    tree({ aux: "folder", "aux/a": 1 }),
    tree({}, WINDOWS),
    ["!aux badName"],
  ],
  ["the same names are fine on Linux", tree({ "a:b": 1 }), tree({}), ["+a:b"]],
  [
    "names from Object",
    tree({ constructor: 1, __proto__x: 1, toString: 1 }),
    tree({ constructor: 1 }),
    ["+__proto__x", "+toString"],
  ],
  [
    "a clock an hour off on most files",
    tree({ a: [1, T], b: [2, T], c: [3, T] }),
    tree({ a: [1, T + HOUR], b: [2, T + HOUR + 1500], c: [9, T] }),
    ["~c"],
  ],
];

describe("planSync", () => {
  it.each(cases)("%s", (_name, source, target, expected) => {
    expect(short(planSync(source, target)).sort()).toEqual(
      [...expected].sort(),
    );
  });

  it("does nothing when it runs again on what it made", () => {
    for (const [name, source, target] of cases) {
      const plan = planSync(source, target);
      const at = (path: string) =>
        source.entries.find((entry) => entry.path === path)!;
      const gone = (path: string) =>
        plan.extras.some(
          (item) => path === item.path || path.startsWith(`${item.path}/`),
        );
      const kept = target.entries.filter(
        (entry) =>
          !gone(entry.path) && !plan.copies.some((c) => c.to === entry.path),
      );
      const after: SyncTree = {
        ...target,
        entries: [
          ...kept,
          ...plan.folders.map((path) => ({
            path,
            type: "folder" as const,
            size: 0,
            modified: T,
          })),
          ...plan.copies.map((c) => ({
            ...at(c.from),
            path: c.to,
            modified: c.modified,
          })),
        ].sort((a, b) => a.path.length - b.path.length),
      };
      const again = planSync(source, after);
      expect([again.folders, again.copies, again.extras], name).toEqual([
        [],
        [],
        [],
      ]);
    }
  });

  it("counts files, bytes and what stays the same", () => {
    const plan = planSync(
      tree({ a: 1, b: 10, n: 100 }),
      tree({ a: 1, b: 9, x: 7, d: "folder", "d/y": 1, "d/z": 2, e: "folder" }),
    );
    expect(plan.same).toBe(1);
    expect(copyBytes(plan)).toBe(110);
    expect(deleteCount(plan)).toBe(4);
    expect(plan.sourceFiles).toBe(3);
    expect(plan.targetFiles).toBe(5);
  });

  it("takes checksums over times", () => {
    const source = tree({ a: [1, T], b: [1, T], c: [1, T], d: [1, T] });
    const target = tree({ a: [1, T + 9e5], b: [1, T], c: [2, T], d: [1, T] });
    expect(pairsToHash(source, target).map((p) => p.source.path)).toEqual([
      "a",
      "b",
      "d",
    ]);
    const plan = planSync(source, target, {
      source: new Map([
        ["a", "1"],
        ["b", "1"],
        ["d", null],
      ]),
      target: new Map([
        ["a", "1"],
        ["b", "2"],
        ["d", "1"],
      ]),
    });
    expect(short(plan)).toEqual(["~b", "~c", "!d unread"]);
    expect(plan.same).toBe(1);
  });
});

describe("clockShift", () => {
  const pairs = (...diffs: number[]) =>
    diffs.map((diff, i) => ({
      source: { path: `${i}`, type: "file" as const, size: 1, modified: T },
      target: {
        path: `${i}`,
        type: "file" as const,
        size: 1,
        modified: T + diff,
      },
    }));

  it.each([
    [[HOUR, HOUR], HOUR],
    [[-5.75 * HOUR, -5.75 * HOUR + 2000], -5.75 * HOUR],
    [[HOUR], 0],
    [[HOUR, HOUR, 0, 0], 0],
    [[HOUR + 60_000, HOUR + 60_000], 0],
    [[25 * HOUR, 25 * HOUR], 0],
    [[0, 0, 0], 0],
  ])("%j", (diffs, shift) => {
    expect(clockShift(pairs(...diffs))).toBe(shift);
  });
});

describe("deleteWarning", () => {
  it.each([
    ["nothing extra", tree({ a: 1 }), tree({ a: 1 }), null],
    ["an empty source", tree({}), tree({ a: 1 }), "empty"],
    ["only folders left", tree({ d: "folder" }), tree({ a: 1 }), "empty"],
    ["most would go", tree({ a: 1 }), tree({ a: 1, b: 1, c: 1 }), "most"],
    ["half would go", tree({ a: 1 }), tree({ a: 1, b: 1 }), null],
  ])("%s", (_name, source, target, warning) => {
    expect(deleteWarning(planSync(source, target))).toBe(warning);
  });
});

it("samePlan sees any change in what would happen", () => {
  const source = tree({ a: 1, b: 2 });
  const plan = planSync(source, tree({ c: 1 }));
  expect(samePlan(plan, planSync(source, tree({ c: 1 })))).toBe(true);
  expect(samePlan(plan, planSync(source, tree({ c: 2 })))).toBe(false);
  expect(samePlan(plan, planSync(source, tree({ a: 1, c: 1 })))).toBe(false);
  expect(samePlan(plan, planSync(tree({ a: 1, b: 3 }), tree({ c: 1 })))).toBe(
    false,
  );
});
