import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { firstLoadFiles } from "./first-load.mjs";
import {
  localeSplit,
  namesIn,
  sortStrings,
  splitStrings,
} from "./vite-locale-split.mjs";

const root = process.cwd();
const en = JSON.parse(
  fs.readFileSync(path.join(root, "src/ui/locales/en.json"), "utf8"),
);

type Tree = { [key: string]: unknown };
function keysOf(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? keysOf(value as Tree, `${prefix}${key}.`)
      : [prefix + key],
  );
}
const at = (tree: unknown, key: string) =>
  key.split(".").reduce((level, part) => (level as Tree)?.[part], tree);

describe("the files of the first page load", () => {
  const { login, all } = firstLoadFiles(root);
  const has = (set: Set<string>, file: string) =>
    set.has(path.join(root, file));

  it("follows what the login page and the shell import", () => {
    expect(has(login, "src/ui/auth/LoginPage.tsx")).toBe(true);
    expect(has(login, "src/ui/shell/ShellRoot.tsx")).toBe(false);
    expect(has(all, "src/ui/shell/ShellRoot.tsx")).toBe(true);
    expect(has(all, "src/ui/features/docker/index.tsx")).toBe(true);
    expect(has(all, "src/types/ui-preferences.ts")).toBe(true);
  });

  it("takes only the api files whose names are used", () => {
    expect(has(login, "src/ui/api/auth-api.ts")).toBe(true);
    expect(has(login, "src/ui/api/dashboard-api.ts")).toBe(false);
  });

  // These grew the first load by tens of kilobytes. import() them.
  it.each([
    "src/ui/plugin-host/frames/frame-plugins.ts",
    "src/ui/plugin-host/frames/FrameStateSync.tsx",
    "src/ui/plugin-host/frames/frame-connection.ts",
    "src/ui/features/homepage/widgets/ClockWidget.tsx",
    "src/ui/features/ssh-terminal/look/theme-palettes.ts",
    "src/ui/features/snippets/SnippetEditor.tsx",
    "src/ui/shell/frame/find-more.ts",
  ])("leaves %s for later", (file) => {
    expect(fs.existsSync(path.join(root, file))).toBe(true);
    expect(has(all, file)).toBe(false);
  });
});

describe("namesIn", () => {
  it("finds whole names and the starts of ones put together", () => {
    const { whole, starts } = namesIn(
      'const { t } = x; t("hosts.title"); t("files.kind." + kind); t(`jobs.state.${s}`);',
    );
    expect([...whole]).toContain("hosts.title");
    expect([...starts].sort()).toEqual(["files.kind.", "jobs.state."]);
  });

  it("joins a short start with the file's own words, not all below it", () => {
    const { whole, starts } = namesIn(
      'const labels = ["online", "offline"]; t(`hosts.${label}`);',
    );
    expect(whole.has("hosts.online")).toBe(true);
    expect(starts.size).toBe(0);
  });
});

describe("splitStrings", () => {
  it("keeps plurals, lists and started names together", () => {
    const [first, rest] = splitStrings(
      {
        hosts: { count_one: "a", count_other: "b", other: "c" },
        jobs: { state: { done: "d" } },
        tips: { list: ["x", "y"], more: "z" },
      },
      {
        whole: new Set(["hosts.count", "tips.list"]),
        starts: new Set(["jobs.state."]),
      },
    );
    expect(first).toEqual({
      hosts: { count_one: "a", count_other: "b" },
      jobs: { state: { done: "d" } },
      tips: { list: ["x", "y"] },
    });
    expect(rest).toEqual({ hosts: { other: "c" }, tips: { more: "z" } });
  });
});

describe("sorting en.json", () => {
  const sorted = sortStrings(root, en);

  it("loses and doubles nothing", () => {
    const { features, ...core } = en;
    expect([...keysOf(sorted.core), ...keysOf(sorted.rest)].sort()).toEqual(
      keysOf(core).sort(),
    );
    for (const id of Object.keys(features))
      expect(
        [
          ...keysOf(sorted.features[id]),
          ...keysOf(sorted.featureRest[id]),
        ].sort(),
        id,
      ).toEqual(keysOf(features[id]).sort());
  });

  it.each(["common.save", "auth.pluginLogin.signIn", "frame.addHost"])(
    "%s comes first",
    (key) => expect(at(sorted.core, key)).toBe(at(en, key)),
  );

  it("sends the shell's strings with it, kept under classic-layout", () => {
    expect(
      at(sorted.features["classic-layout"], "commandPalette.links"),
    ).toBeTruthy();
  });

  it("sends a protocol's name before its editor opens", () => {
    for (const id of ["ftp", "webdav", "smb"])
      expect(
        at(sorted.features["file-manager"], `${id}.title`),
        id,
      ).toBeTruthy();
  });

  it("sends what the server calls each way to sign in", () => {
    for (const [id, keys] of Object.entries({
      totp: ["factor", "challenge.enterCode"],
      webauthn: ["signIn", "securityKey.title"],
      ldap: ["loginWithLdap", "username", "password"],
      sso: ["loginWithSso"],
    }))
      for (const key of keys) {
        expect(at(en.features[id], key), `${id} ${key}`).toBeTruthy();
        expect(at(sorted.features[id], key), `${id} ${key}`).toBe(
          at(en.features[id], key),
        );
      }
  });

  it("leaves most of the text for later", () => {
    const size = (tree: unknown) => JSON.stringify(tree).length;
    expect(size(sorted.core) + size(sorted.features)).toBeLessThan(
      size(en) / 3,
    );
  });
});

describe("the build plugin", () => {
  function plugin(command: "build" | "serve") {
    const made = localeSplit(root);
    made.configResolved({ command });
    const context = { addWatchFile: () => {} };
    return {
      load: (id: string) => made.load.call(context, id) as string,
      transform: (code: string, file: string) =>
        made.transform(code, path.join(root, file)) as { code: string } | null,
    };
  }
  const read = (module: string) =>
    JSON.parse(module.replace(/^export default /, "").replace(/;$/, ""));

  it("gives a dev server and tests every string at once", () => {
    const { features, ...core } = en;
    const dev = plugin("serve");
    expect(read(dev.load("\0virtual:termix-en"))).toEqual(core);
    expect(read(dev.load("\0virtual:termix-en-feature/docker"))).toEqual(
      features.docker,
    );
    expect(
      dev.transform('t("a.b")', "src/ui/settings/server/Tls.tsx"),
    ).toBeNull();
  });

  it("has a later file import the strings it needs", () => {
    const build = plugin("build");
    const later = (file: string, code = 't("a.b")') =>
      build.transform(code, file)?.code ?? "";
    expect(later("src/ui/settings/server/Tls.tsx")).toContain(
      'import "virtual:termix-en-rest";',
    );
    expect(later("src/ui/features/docker/DockerTab.tsx")).toContain(
      'import "virtual:termix-en-rest/docker";',
    );
    expect(later("src/ui/settings/server/Tls.tsx", "export {}")).toBe("");
    // It is part of the first load, so its strings came with it.
    expect(later("src/ui/shell/ShellRoot.tsx")).toBe("");
    expect(build.load("\0virtual:termix-en-later")).toContain(
      'import("virtual:termix-en-rest/docker")',
    );
  });
});
