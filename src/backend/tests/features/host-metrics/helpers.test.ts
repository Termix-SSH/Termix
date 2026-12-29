import { describe, it, expect } from "vitest";
import {
  connectionLog,
  sudoPasswordOf,
  supportsMetrics,
  type MetricsHost,
} from "../../../features/host-metrics/helpers.js";
import { createFakeContext } from "../../../plugins/sdk/testing.js";

const ssh = createFakeContext().ctx.ssh;

describe("supportsMetrics", () => {
  it("supports plain ssh hosts", async () => {
    expect(
      await supportsMetrics(
        { connectionType: "ssh", authType: "password", password: "pw" },
        ssh,
      ),
    ).toBe(true);
  });

  it("defaults missing connectionType to ssh", async () => {
    expect(await supportsMetrics({ authType: "key" }, ssh)).toBe(true);
  });

  it("leaves a host with no saved password to the person", async () => {
    const host = { connectionType: "ssh", authType: "password" };
    expect(await supportsMetrics(host, ssh)).toBe(false);
    // A session they opened themselves can still be read.
    expect(await supportsMetrics(host, ssh, () => true)).toBe(true);
  });

  it("rejects remote desktop only hosts", async () => {
    expect(await supportsMetrics({ connectionType: "rdp" }, ssh)).toBe(false);
    expect(await supportsMetrics({ connectionType: "vnc" }, ssh)).toBe(false);
    expect(await supportsMetrics({ connectionType: "telnet" }, ssh)).toBe(
      false,
    );
  });

  it("accepts a remote desktop host that also has ssh on", async () => {
    expect(
      await supportsMetrics(
        {
          connectionType: "rdp",
          enableSsh: true,
          authType: "password",
          password: "pw",
        },
        ssh,
      ),
    ).toBe(true);
  });

  it("rejects ssh hosts that cannot connect unattended", async () => {
    expect(
      await supportsMetrics({ connectionType: "ssh", authType: "none" }, ssh),
    ).toBe(false);
    expect(
      await supportsMetrics({ connectionType: "ssh", authType: "opkssh" }, ssh),
    ).toBe(false);
  });

  it("accepts any ssh host with a session opened from the tab", async () => {
    expect(
      await supportsMetrics(
        { connectionType: "ssh", authType: "opkssh" },
        ssh,
        () => true,
      ),
    ).toBe(true);
    expect(
      await supportsMetrics(
        { connectionType: "rdp", authType: "opkssh" },
        ssh,
        () => true,
      ),
    ).toBe(false);
  });
});

describe("connectionLog", () => {
  it("builds a log entry without id or timestamp", () => {
    const entry = connectionLog("info", "connection", "Connecting", {
      hostId: 1,
    });
    expect(entry).toEqual({
      type: "info",
      stage: "connection",
      message: "Connecting",
      details: { hostId: 1 },
    });
  });
});

describe("sudoPasswordOf", () => {
  const host = (extra: Partial<MetricsHost>) =>
    ({
      id: 1,
      ip: "h",
      port: 22,
      username: "u",
      userId: "o",
      ...extra,
    }) as MetricsHost;

  it("reads the sudo password core resolved for the host", () => {
    // Core's resolver already folds a 2.8 terminal_config copy into it.
    expect(sudoPasswordOf(host({ sudoPassword: "a" }))).toBe("a");
    expect(sudoPasswordOf(host({ sudoPassword: "" }))).toBeUndefined();
    expect(sudoPasswordOf(host({}))).toBeUndefined();
  });
});
