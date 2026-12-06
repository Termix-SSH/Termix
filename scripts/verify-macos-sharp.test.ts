import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  expectedArchitecture,
  verifyApp,
  verifyPluginRuntime,
  verifyPluginRuntimeSignatures,
} = require("./verify-macos-sharp.cjs");

const temporaryDirectories: string[] = [];

// A universal build has mergeASARs: false, so @electron/universal ships
// app-x64.asar.unpacked and app-arm64.asar.unpacked side by side instead of
// a single app.asar.unpacked. A plain x64/arm64-only build only ever has one.
function createApp(architectures: string[], universal = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "termix-sharp-test-"));
  temporaryDirectories.push(root);
  const app = path.join(root, "Termix.app");

  for (const architecture of architectures) {
    const unpackedDir = universal
      ? `app-${architecture}.asar.unpacked`
      : "app.asar.unpacked";
    const modules = path.join(
      app,
      `Contents/Resources/${unpackedDir}/node_modules/@img`,
    );
    const sharp = path.join(modules, `sharp-darwin-${architecture}/lib`);
    const libvips = path.join(
      modules,
      `sharp-libvips-darwin-${architecture}/lib`,
    );
    fs.mkdirSync(sharp, { recursive: true });
    fs.mkdirSync(libvips, { recursive: true });
    fs.writeFileSync(path.join(sharp, `sharp-darwin-${architecture}.node`), "");
    fs.writeFileSync(path.join(libvips, "libvips.dylib"), "");
  }

  return app;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("macOS sharp artifact verification", () => {
  it("derives the expected architecture from artifact names", () => {
    expect(expectedArchitecture("termix_macos_x64_dmg.dmg")).toBe("x64");
    expect(expectedArchitecture("termix_macos_arm64_dmg.dmg")).toBe("arm64");
    expect(expectedArchitecture("termix_macos_universal_mas.pkg")).toBe(
      "universal",
    );
  });

  it("accepts a universal app with both sharp architectures", () => {
    expect(() =>
      verifyApp(createApp(["x64", "arm64"], true), "universal", false),
    ).not.toThrow();
  });

  it("rejects a universal app missing one architecture's sharp binaries", () => {
    expect(() =>
      verifyApp(createApp(["arm64"], true), "universal", false),
    ).toThrow(/sharp-darwin-x64/);
  });

  it("rejects an x64 app containing only arm64 sharp binaries", () => {
    expect(() => verifyApp(createApp(["arm64"]), "x64", false)).toThrow(
      /sharp-darwin-x64/,
    );
  });
});

const CPU = { x64: 0x01000007, arm64: 0x0100000c } as const;

function thinMachO(arch: keyof typeof CPU) {
  const buffer = Buffer.alloc(64);
  buffer.writeUInt32LE(0xfeedfacf, 0);
  buffer.writeUInt32LE(CPU[arch], 4);
  return buffer;
}

function fatMachO(arches: (keyof typeof CPU)[]) {
  const buffer = Buffer.alloc(8 + arches.length * 20 + 64);
  buffer.writeUInt32BE(0xcafebabe, 0);
  buffer.writeUInt32BE(arches.length, 4);
  arches.forEach((arch, i) => buffer.writeUInt32BE(CPU[arch], 8 + i * 20));
  return buffer;
}

function appWithRuntime(files: Record<string, Buffer>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "termix-runtime-test-"));
  temporaryDirectories.push(root);
  const app = path.join(root, "Termix.app");
  const runtime = path.join(app, "Contents/Resources/plugin-runtime");
  fs.mkdirSync(runtime, { recursive: true });
  for (const [name, data] of Object.entries(files)) {
    fs.writeFileSync(path.join(runtime, name), data);
  }
  return app;
}

describe("macOS plugin runtime verification", () => {
  it("accepts a universal app with a universal node and sandbox helper", () => {
    const app = appWithRuntime({
      node: fatMachO(["x64", "arm64"]),
      "termix-plugin-jail": fatMachO(["x64", "arm64"]),
    });
    expect(() => verifyPluginRuntime(app, "universal")).not.toThrow();
  });

  it("rejects an App Store package built without the plugin runtime", () => {
    const app = appWithRuntime({});
    expect(() => verifyPluginRuntime(app, "universal")).toThrow(
      /missing plugin-runtime\/node/,
    );
  });

  it("rejects a universal app whose node lacks arm64 code", () => {
    const app = appWithRuntime({
      node: thinMachO("x64"),
      "termix-plugin-jail": fatMachO(["x64", "arm64"]),
    });
    expect(() => verifyPluginRuntime(app, "universal")).toThrow(
      /plugin-runtime\/node has no arm64 code/,
    );
  });

  it("accepts a thin arm64 app", () => {
    const app = appWithRuntime({
      node: thinMachO("arm64"),
      "termix-plugin-jail": thinMachO("arm64"),
    });
    expect(() => verifyPluginRuntime(app, "arm64")).not.toThrow();
  });
});

describe("Mac App Store plugin runtime signatures", () => {
  const inherit =
    "<key>com.apple.security.app-sandbox</key><true/><key>com.apple.security.inherit</key><true/>";

  function fakeCodesign(
    files: Record<string, { team?: string; xml?: string }>,
  ) {
    return (_cmd: string, args: string[]) => {
      const target = args[args.length - 1];
      const entry = Object.entries(files).find(([name]) =>
        target.endsWith(name),
      )?.[1];
      if (!entry?.team) return { status: 1, stdout: "", stderr: "not signed" };
      if (args[0] === "-dv") {
        return {
          status: 0,
          stdout: "",
          stderr: `TeamIdentifier=${entry.team}\n`,
        };
      }
      if (args.includes("--entitlements")) {
        return { status: 0, stdout: entry.xml ?? "", stderr: "" };
      }
      return { status: 0, stdout: "", stderr: "" };
    };
  }

  it("accepts runtime files signed by the app's team with the inherit entitlement", () => {
    const exec = fakeCodesign({
      "Termix.app": { team: "TEAM1" },
      "plugin-runtime/node": { team: "TEAM1", xml: inherit },
      "plugin-runtime/termix-plugin-jail": { team: "TEAM1", xml: inherit },
    });
    expect(() =>
      verifyPluginRuntimeSignatures("/x/Termix.app", exec),
    ).not.toThrow();
  });

  it("rejects a runtime file signed without the inherit entitlement", () => {
    const exec = fakeCodesign({
      "Termix.app": { team: "TEAM1" },
      "plugin-runtime/node": {
        team: "TEAM1",
        xml: "<key>com.apple.security.app-sandbox</key>",
      },
      "plugin-runtime/termix-plugin-jail": { team: "TEAM1", xml: inherit },
    });
    expect(() => verifyPluginRuntimeSignatures("/x/Termix.app", exec)).toThrow(
      /node lacks the com.apple.security.inherit entitlement/,
    );
  });

  it("rejects an unsigned runtime file", () => {
    const exec = fakeCodesign({
      "Termix.app": { team: "TEAM1" },
      "plugin-runtime/node": { team: "TEAM1", xml: inherit },
    });
    expect(() => verifyPluginRuntimeSignatures("/x/Termix.app", exec)).toThrow(
      /termix-plugin-jail is not signed by the app's team/,
    );
  });
});
