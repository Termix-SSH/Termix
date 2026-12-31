import { describe, expect, it } from "vitest";
import {
  mayOpenDirectly,
  sharesCookieSiteWithPage,
} from "@/features/web-endpoint/cookie-site";
import {
  DIRECT_SANDBOX,
  PAGE_SANDBOX,
  readPageMessage,
  walked,
} from "@/features/web-endpoint/frame-messages";

const frame = {} as Window;
const read = (data: unknown, origin = "null", source: unknown = frame) =>
  readPageMessage({ data, origin, source: source as Window }, frame);

describe("the frame", () => {
  it("never shares an origin with Termix, opens windows or moves the top", () => {
    for (const list of [PAGE_SANDBOX, DIRECT_SANDBOX]) {
      expect(list).not.toMatch(/same-origin|popups|top-navigation/);
    }
  });
});

describe("what a page may say", () => {
  it("reads the messages of the sandboxed frame", () => {
    expect(read({ termixPage: "ready", path: "/a" })).toEqual({
      type: "ready",
      path: "/a",
    });
    expect(read({ termixPage: "path", path: "/b?c#d" })).toEqual({
      type: "path",
      path: "/b?c#d",
    });
    expect(read({ termixPage: "blocked" })).toEqual({ type: "blocked" });
    expect(read({ termixPage: "open", url: "https://a.test" })).toEqual({
      type: "open",
      url: "https://a.test/",
    });
    expect(
      read({ termixPage: "problem", problem: "elsewhere", url: "http://b" }),
    ).toEqual({ type: "problem", problem: "elsewhere", url: "http://b/" });
  });

  it("ignores another window, and a page that has an origin", () => {
    const data = { termixPage: "ready", path: "/" };
    expect(read(data, "null", {})).toBeNull();
    expect(read(data, "https://termix.test")).toBeNull();
    expect(
      readPageMessage({ data, origin: "null", source: null }, null),
    ).toBeNull();
  });

  it("ignores anything it doesn't know, and script addresses", () => {
    for (const data of [
      null,
      "ready",
      {},
      { termixPage: "ready", path: "https://evil.test/" },
      { termixPage: "path", path: `/${"a".repeat(5000)}` },
      { termixPage: "open", url: "javascript:alert(1)" },
      { termixPage: "open", url: "not an address" },
      { termixPage: "open" },
      { termixPage: "problem", problem: "constructor" },
      { termixPage: "launch" },
    ]) {
      expect(read(data)).toBeNull();
    }
    expect(
      read({
        termixPage: "problem",
        problem: "elsewhere",
        url: "javascript:alert(1)",
      }),
    ).toEqual({ type: "problem", problem: "elsewhere", url: undefined });
  });
});

describe("the tab's own back button", () => {
  it("follows the page there and back", () => {
    let trail = walked([], "/");
    trail = walked(trail, "/a");
    expect(walked(trail, "/a")).toEqual(["/", "/a"]);
    expect(walked(trail, "/b")).toEqual(["/", "/a", "/b"]);
    expect(walked(trail, "/")).toEqual(["/"]);
    for (let n = 0; n < 200; n++) trail = walked(trail, `/${n}`);
    expect(trail).toHaveLength(100);
  });
});

describe("a page on Termix's own site", () => {
  it("shares cookies on the same name, a parent or a sub domain", () => {
    for (const [target, page] of [
      ["nas.lan", "nas.lan"],
      [" NAS.lan. ", "nas.lan"],
      ["[fd12::5]", "fd12::5"],
      ["example.com", "termix.example.com"],
      ["pve.termix.example.com", "termix.example.com"],
    ]) {
      expect(sharesCookieSiteWithPage(target, page)).toBe(true);
    }
  });

  it("is not a different name, a shared ending or nothing", () => {
    for (const [target, page] of [
      ["a.example.com", "b.example.com"],
      ["notexample.com", "example.com"],
      ["10.0.0.1", "10.0.0.2"],
      ["", "example.com"],
      ["example.com", ""],
    ]) {
      expect(sharesCookieSiteWithPage(target, page)).toBe(false);
    }
  });

  it("is not opened from here", () => {
    expect(mayOpenDirectly(`http://${window.location.hostname}:8006/`)).toBe(
      false,
    );
    expect(mayOpenDirectly("https://nas.elsewhere.test/")).toBe(true);
  });
});
