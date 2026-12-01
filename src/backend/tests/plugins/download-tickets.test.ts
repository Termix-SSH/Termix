import { afterEach, describe, expect, it, vi } from "vitest";
import {
  consumeDownloadTicket,
  downloadTarget,
  issueDownloadTicket,
  resetDownloadTickets,
} from "../../plugins/download-tickets.js";

afterEach(() => {
  resetDownloadTickets();
  vi.useRealTimers();
});

const issue = (target = "/download?b=2&a=1", sessionId = "s1") =>
  issueDownloadTicket({
    pluginId: "fm",
    sessionId,
    target: downloadTarget(target)!,
    token: "jwt",
  });

describe("downloadTarget", () => {
  it("keeps a plain path and sorts its query", () => {
    expect(downloadTarget("/download?b=2&a=1")).toBe("/download?a=1&b=2");
    expect(downloadTarget("/zip")).toBe("/zip");
    expect(downloadTarget("/x?a=1&_download=old")).toBe("/x?a=1");
  });

  it("refuses anything that is not a plain path under the plugin", () => {
    for (const bad of [
      undefined,
      "",
      "download",
      "//evil.example/x",
      "/a/../../users",
      "/a/%2e%2e/users",
      "/a\b",
      "/a#b",
      "/a\nb",
      `/${"a".repeat(2001)}`,
    ]) {
      expect(downloadTarget(bad)).toBeNull();
    }
  });
});

describe("download tickets", () => {
  it("hands its token over once for the same path in any query order", () => {
    const ticket = issue()!;
    expect(consumeDownloadTicket(ticket, "fm", "/download?a=1&b=2")).toBe(
      "jwt",
    );
    expect(consumeDownloadTicket(ticket, "fm", "/download?a=1&b=2")).toBeNull();
  });

  it("dies on a wrong plugin or path", () => {
    const one = issue()!;
    expect(consumeDownloadTicket(one, "other", "/download?a=1&b=2")).toBeNull();
    expect(consumeDownloadTicket(one, "fm", "/download?a=1&b=2")).toBeNull();
    const two = issue()!;
    expect(consumeDownloadTicket(two, "fm", "/download?a=1")).toBeNull();
  });

  it("ends after a minute", () => {
    vi.useFakeTimers();
    const ticket = issue()!;
    vi.advanceTimersByTime(61_000);
    expect(consumeDownloadTicket(ticket, "fm", "/download?a=1&b=2")).toBeNull();
  });

  it("caps open tickets per session", () => {
    for (let i = 0; i < 20; i += 1) expect(issue()).toBeTruthy();
    expect(issue()).toBeNull();
    expect(issue("/download", "s2")).toBeTruthy();
  });
});
