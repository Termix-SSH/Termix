import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { launchNativeRdp } from "../../../features/remote-desktop/native-rdp";

let dir: string | null = null;

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = null;
});

// Only a file can name these, so the host goes through one.
const settings = { "initial-program": "cmd.exe" };
const start = async () => ({ success: true });

describe("launchNativeRdp", () => {
  it("starts mstsc without a file when its command line is enough", async () => {
    const open = vi.fn();
    const starts = vi.fn(start);
    const result = await launchNativeRdp(
      {
        host: "10.0.0.7",
        port: 3390,
        username: "alice",
        domain: "CORP",
        settings: { console: true, width: "1600", height: "900" },
      },
      { dataDir: async () => "/nowhere", open, start: starts },
      "win32",
    );
    expect(result).toEqual({ success: true, signInAs: "CORP\\alice" });
    expect(open).not.toHaveBeenCalled();
    expect(starts).toHaveBeenCalledWith({
      host: "10.0.0.7",
      port: 3390,
      console: true,
      width: 1600,
      height: 900,
    });
  });

  it("passes on why mstsc did not start", async () => {
    const failed = { success: false, error: "missing" };
    expect(
      await launchNativeRdp(
        { host: "h", username: "alice" },
        {
          dataDir: async () => "/nowhere",
          open: vi.fn(),
          start: async () => failed,
        },
        "win32",
      ),
    ).toEqual(failed);
  });

  it("writes the .rdp file in its own data folder and has the app open it", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-native-"));
    const open = vi.fn(async (file: string) => {
      expect(fs.readFileSync(file, "utf8")).toContain(
        "full address:s:server.example.com:3389",
      );
    });
    const result = await launchNativeRdp(
      { host: "server.example.com", port: 3389, settings },
      { dataDir: async () => dir!, open, start },
      "win32",
    );
    expect(result).toEqual({ success: true, file: true });
    const opened = open.mock.calls[0][0];
    expect(opened.startsWith(path.join(dir, "native-rdp"))).toBe(true);
    expect(path.basename(opened)).toBe("connection.rdp");
  });

  it("reports a failed open and cleans up", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rd-native-"));
    const result = await launchNativeRdp(
      { host: "server.example.com", port: 3389, settings },
      {
        dataDir: async () => dir!,
        open: async () => {
          throw new Error("no handler for .rdp");
        },
        start,
      },
      "win32",
    );
    expect(result).toEqual({ success: false, error: "no handler for .rdp" });
    await new Promise((r) => setTimeout(r, 20));
    expect(fs.readdirSync(path.join(dir, "native-rdp"))).toEqual([]);
  });

  it("is Windows only", async () => {
    const open = vi.fn();
    const result = await launchNativeRdp(
      { host: "h" },
      { dataDir: async () => "/x", open, start },
      "linux",
    );
    expect(result.success).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
