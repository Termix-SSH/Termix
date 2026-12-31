import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConfigStore } from "../../../features/tunnels/c2s-local/config-store.js";

vi.mock("../../../features/tunnels/c2s-local/runtime.js", () => ({
  checkLocalPortAvailable: async () => ({ available: true }),
}));

// The desktop's user data folder as core sees it. The plugin process can't
// open it, so the fake below maps it to a temp folder the way core would.
const USER_DATA = "/termix-user-data-outside-the-plugin-folder";

let real: string;

function toReal(p: string): string {
  return path.join(real, path.relative(USER_DATA, p));
}

function fakeLocalFs() {
  const calls: string[] = [];
  const localFs = {
    exists: async (paths: string[]) => {
      calls.push("exists");
      return paths.filter((p) => fs.existsSync(toReal(p)));
    },
    openRead: async (p: string) => {
      calls.push("openRead");
      const data = fs.readFileSync(toReal(p));
      return { stream: Readable.from([data]), size: data.length };
    },
    openDownload: async (options: {
      rootPath: string;
      destPath: string;
      transferId: string;
      overwrite?: boolean;
    }) => {
      calls.push(`openDownload overwrite=${options.overwrite}`);
      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      const ended = new Promise((resolve) => stream.on("end", resolve));
      return {
        path: options.destPath,
        stream,
        publish: async () => {
          await ended;
          fs.writeFileSync(toReal(options.destPath), Buffer.concat(chunks));
          return options.destPath;
        },
        abort: async () => {},
      };
    },
  };
  return { localFs, calls };
}

beforeEach(() => {
  real = fs.mkdtempSync(path.join(os.tmpdir(), "tunnels-config-"));
});

afterEach(() => {
  fs.rmSync(real, { recursive: true, force: true });
});

const tunnel = {
  name: "web",
  mode: "local",
  sourcePort: 8080,
  endpointHost: "db",
  endpointPort: 80,
};

describe("client tunnel config store", () => {
  it("reads the list saved by earlier versions next to the app's settings", async () => {
    fs.writeFileSync(
      path.join(real, "c2s-tunnels.json"),
      JSON.stringify([tunnel]),
    );
    const { localFs } = fakeLocalFs();
    const store = createConfigStore(USER_DATA, localFs as never);

    expect(await store.read()).toEqual([tunnel]);
  });

  it("saves through core instead of opening the file itself", async () => {
    const { localFs, calls } = fakeLocalFs();
    const store = createConfigStore(USER_DATA, localFs as never);

    expect(await store.save([tunnel], () => false)).toEqual({ success: true });
    expect(calls).toContain("openDownload overwrite=true");
    expect(
      JSON.parse(fs.readFileSync(path.join(real, "c2s-tunnels.json"), "utf8")),
    ).toEqual([tunnel]);
    expect(await store.read()).toEqual([tunnel]);
  });

  it("answers an empty list when nothing was saved", async () => {
    const { localFs, calls } = fakeLocalFs();
    const store = createConfigStore(USER_DATA, localFs as never);

    expect(await store.read()).toEqual([]);
    expect(calls).not.toContain("openRead");
  });

  it("runs two saves one after the other", async () => {
    const { localFs } = fakeLocalFs();
    const store = createConfigStore(USER_DATA, localFs as never);
    const second = { ...tunnel, name: "db", sourcePort: 5432 };

    const results = await Promise.all([
      store.save([tunnel], () => false),
      store.save([tunnel, second], () => false),
    ]);

    expect(results).toEqual([{ success: true }, { success: true }]);
    expect(await store.read()).toEqual([tunnel, second]);
  });

  it("reports a failed write", async () => {
    const { localFs } = fakeLocalFs();
    localFs.openDownload = async () => {
      throw new Error("disk full");
    };
    const store = createConfigStore(USER_DATA, localFs as never);

    expect(await store.save([tunnel], () => false)).toEqual({
      success: false,
      error: "disk full",
    });
  });
});
