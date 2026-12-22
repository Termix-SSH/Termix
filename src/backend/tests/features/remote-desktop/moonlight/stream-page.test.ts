import vm from "node:vm";
import { describe, expect, it } from "vitest";
import {
  allowedRequest,
  configScript,
  offerPcId,
  socketPcId,
  type MoonlightTarget,
} from "../../../../features/remote-desktop/moonlight/stream-page.js";

const target = (streams: string[] = []): MoonlightTarget => ({
  hostId: 1,
  pcId: 9,
  streams: new Set(streams),
});

describe("allowedRequest", () => {
  it("passes the stream page, its files and its calls", () => {
    for (const path of [
      "/stream.html",
      "/stream.js",
      "/resources/moonlight.svg",
      "/api/authenticate",
      "/api/role",
      "/api/host/stream/webrtc",
    ]) {
      expect(allowedRequest(target(), "GET", path), path).toBe(true);
    }
    expect(allowedRequest(target(), "POST", "/api/host/stream/webrtc")).toBe(
      true,
    );
  });

  it("keeps Moonlight Web's own pages and other calls out", () => {
    for (const [method, path] of [
      ["GET", "/"],
      ["GET", "/admin.html"],
      ["GET", "/index.html"],
      ["GET", "/api/user"],
      ["GET", "/api/hosts"],
      ["GET", "/resources/../data.json"],
      ["POST", "/api/host"],
      ["POST", "/api/login"],
      ["PUT", "/stream.html"],
      ["OPTIONS", "/api/host/stream/webrtc"],
      ["DELETE", "/api/host/stream/webrtc"],
    ]) {
      expect(allowedRequest(target(), method, path), path).toBe(false);
    }
  });

  it("lets a page change only the stream it started", () => {
    const mine = "/api/host/stream/webrtc/3";
    const page = target([mine]);
    expect(allowedRequest(page, "PATCH", mine)).toBe(true);
    expect(allowedRequest(page, "DELETE", mine)).toBe(true);
    expect(allowedRequest(page, "PATCH", "/api/host/stream/webrtc/4")).toBe(
      false,
    );
  });
});

describe("the PC a stream names", () => {
  it("reads it from the offer", () => {
    expect(offerPcId("v=0\r\na=x-moonlight-host-id:9\r\n")).toBe(9);
    expect(offerPcId("v=0\r\n")).toBeNull();
    expect(offerPcId("a=x-moonlight-host-id:9x\r\n")).toBeNull();
  });

  it("refuses an offer that names two", () => {
    expect(
      offerPcId("a=x-moonlight-host-id:9\r\na=x-moonlight-host-id:10\r\n"),
    ).toBeNull();
  });

  it("reads it from the first socket message", () => {
    expect(socketPcId('{"Request":{"host_id":9}}')).toBe(9);
    expect(socketPcId('{"Request":{"host_id":"9"}}')).toBeNull();
    expect(socketPcId('{"Other":1}')).toBeNull();
    expect(socketPcId("null")).toBeNull();
    expect(socketPcId("{")).toBeNull();
  });
});

const PAGE = "/plugin-api/remote-desktop/moonlight/web/T1/stream.html";

function page(extra: Record<string, unknown> = {}, pathname = PAGE) {
  const store = new Map<string, string>();
  const window: Record<string, unknown> = {
    WebSocket: class {},
    location: {
      pathname,
      origin: "http://termix.test",
      href: `http://termix.test${pathname}`,
    },
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    },
    ...extra,
  };
  window.window = window;
  return { window, store };
}

const run = (window: Record<string, unknown>) =>
  vm.runInNewContext(configScript("T1"), window);

describe("configScript", () => {
  it.each(["", "/termix", "/__termix_api/30001"])(
    "finds its prefix and socket under %j",
    (base) => {
      const opened: Array<[string, unknown]> = [];
      class FakeSocket {
        constructor(url: string, protocols?: unknown) {
          opened.push([url, protocols]);
        }
      }
      const { window } = page({ WebSocket: FakeSocket }, base + PAGE);
      run(window);
      const prefix = `${base}/plugin-api/remote-desktop/moonlight/web/T1`;
      expect(window.__CONFIG_JS__).toEqual({ path_prefix: prefix });

      const Socket = window.WebSocket as new (
        url: string,
        protocols?: unknown,
      ) => unknown;
      new Socket(`ws://termix.test${prefix}/api/host/stream/web_socket`);
      new Socket("ws://elsewhere.test/x", "p");
      expect(opened).toEqual([
        [
          `ws://termix.test${base}/plugin-ws/remote-desktop/moonlight/web/api/host/stream/web_socket?ticket=T1`,
          undefined,
        ],
        ["ws://elsewhere.test/x", "p"],
      ]);
    },
  );

  it("gives a sandboxed page storage in memory", () => {
    const { window } = page();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("SecurityError");
      },
    });
    run(window);
    const storage = window.localStorage as Storage;
    expect(JSON.parse(storage.getItem("mlSettings") as string)).toEqual({
      videoCodec: "auto",
    });
    storage.setItem("a", "1");
    expect(storage.getItem("a")).toBe("1");
    storage.removeItem("a");
    expect(storage.getItem("a")).toBeNull();
    storage.clear();
    expect(storage.getItem("mlSettings")).toBeNull();
  });

  it("drops credentials and asks for ICE servers with a GET", async () => {
    const calls: unknown[][] = [];
    const { window } = page({
      fetch: async (...args: unknown[]) => calls.push(args),
    });
    run(window);
    const fetch = window.fetch as (url: string, init?: object) => unknown;
    await fetch("/api/role", { method: "GET", credentials: "include" });
    await fetch("/api/host/stream/webrtc", { method: "OPTIONS" });
    await fetch("/api/role");
    expect(calls).toEqual([
      ["/api/role", { method: "GET", credentials: "same-origin" }],
      ["/api/host/stream/webrtc", { method: "GET" }],
      ["/api/role", undefined],
    ]);
  });

  it("starts the page's workers from a script of its own", () => {
    const started: Array<[string, unknown]> = [];
    const blobs: string[] = [];
    const { window } = page({
      Worker: class {
        constructor(url: string, options?: unknown) {
          started.push([url, options]);
        }
      },
      Blob: class {
        constructor(parts: string[]) {
          blobs.push(parts.join(""));
        }
      },
      URL: Object.assign(
        function (input: string, base?: string) {
          return new URL(input, base);
        },
        { createObjectURL: () => "blob:termix/1" },
      ),
      navigator: {
        getGamepads: () => {
          throw new Error("disallowed by permissions policy");
        },
      },
    });
    run(window);
    const Worker = window.Worker as new (url: unknown, o?: unknown) => unknown;
    new Worker("http://termix.test/web/T1/478.js");
    new Worker("https://elsewhere.test/w.js");
    expect(started).toEqual([
      ["blob:termix/1", undefined],
      ["https://elsewhere.test/w.js", undefined],
    ]);
    expect(blobs).toEqual([
      'importScripts("http://termix.test/web/T1/478.js");',
    ]);
    const nav = window.navigator as { getGamepads: () => unknown };
    expect(nav.getGamepads()).toEqual([]);
  });

  it("starts on auto, and keeps a codec someone picked", () => {
    const codec = (saved?: string) => {
      const { window, store } = page();
      if (saved !== undefined) store.set("mlSettings", saved);
      run(window);
      return store.get("mlSettings");
    };
    expect(codec()).toBe('{"videoCodec":"auto"}');
    expect(codec('{"language":"en"}')).toBe(
      '{"language":"en","videoCodec":"auto"}',
    );
    expect(codec('{"videoCodec":"h264"}')).toBe('{"videoCodec":"h264"}');
    expect(codec("{oops")).toBe("{oops");
  });
});
