// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const source = readFileSync("public/sw.js", "utf8").replace(
  /__TERMIX_SW_BASE_PATH__/g,
  "/termix",
);
const ORIGIN = "https://box.example";

type Handler = (event: Record<string, unknown>) => void;

function load() {
  const handlers: Record<string, Handler> = {};
  const stored = new Map<string, Response>();
  const caches = {
    open: async () => ({
      put: async (key: string, value: Response) => {
        stored.set(key, value);
      },
      match: async (key: string) => stored.get(key)?.clone(),
      addAll: async () => {},
    }),
    match: async () => undefined,
    keys: async () => [],
    delete: async () => true,
  };
  const self = {
    location: new URL(`${ORIGIN}/termix/sw.js`),
    navigator: { onLine: true },
    addEventListener: (name: string, handler: Handler) => {
      handlers[name] = handler;
    },
    registration: { showNotification: vi.fn(async () => {}) },
    clients: {
      claim: async () => {},
      matchAll: vi.fn(async () => [] as unknown[]),
      openWindow: vi.fn(async () => {}),
    },
    skipWaiting: async () => {},
  };
  const net = vi.fn<(request: unknown) => Promise<Response>>();
  new Function("self", "caches", "fetch", source)(self, caches, net);

  /** Fires an event and waits for what it asked to wait for. */
  const fire = async (name: string, event: Record<string, unknown> = {}) => {
    const waiting: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    handlers[name]({
      ...event,
      waitUntil: (promise: Promise<unknown>) => waiting.push(promise),
      respondWith: (promise: Promise<Response>) => {
        answer = promise;
      },
    });
    await Promise.all(waiting);
    return answer && (await answer);
  };
  const go = (path: string, extra: Record<string, unknown> = {}) =>
    fire("fetch", {
      request: {
        url: `${ORIGIN}${path}`,
        method: "GET",
        mode: "navigate",
        destination: "document",
        ...extra,
      },
    });
  return { self, net, fire, go, stored };
}

let worker: ReturnType<typeof load>;
beforeEach(() => {
  worker = load();
});

describe("page loads", () => {
  it("passes on whatever the server or a proxy says", async () => {
    for (const status of [200, 302, 401, 403, 404, 500]) {
      const reply = new Response(status === 302 ? null : "x", { status });
      worker.net.mockResolvedValueOnce(reply);
      expect(await worker.go("/termix/")).toBe(reply);
    }
    // A challenge page from the proxy, even with a gateway status.
    const challenge = new Response("check", {
      status: 503,
      headers: { "cf-mitigated": "challenge" },
    });
    worker.net.mockResolvedValueOnce(challenge);
    expect(await worker.go("/termix/")).toBe(challenge);
  });

  it.each([502, 503, 504, 521, 530])(
    "shows its page for a gateway's %i",
    async (status) => {
      worker.net.mockResolvedValueOnce(new Response("bad", { status }));
      const page = (await worker.go("/termix/"))!;
      expect(await page.text()).toContain("Can&#39;t reach the server");
    },
  );

  it("shows its page with no answer, saying which side it is", async () => {
    worker.net.mockRejectedValue(new TypeError("failed"));
    const down = (await worker.go("/termix/?tab=1"))!;
    const text = await down.text();
    expect(text).toContain("Can&#39;t reach the server");
    expect(text).toContain('href="/termix/?tab=1&amp;termix-direct=1"');
    const policy = down.headers.get("Content-Security-Policy")!;
    expect(policy).not.toContain("unsafe-inline");
    const [, nonce] = policy.match(/script-src 'nonce-([^']+)'/)!;
    expect(text).toContain(`<script nonce="${nonce}">`);
    expect(down.headers.get("Cache-Control")).toBe("no-store");

    worker.self.navigator.onLine = false;
    const offline = (await worker.go("/termix/"))!;
    expect(await offline.text()).toContain("You&#39;re offline");
  });

  it("leaves alone what it must not touch", async () => {
    for (const path of [
      "/termix/?termix-direct=1",
      "/plugin-api/x/login",
      "/host/thing",
      "/api/x",
      "/ws",
    ]) {
      expect(await worker.go(path), path).toBeUndefined();
    }
    expect(
      await worker.go("/termix/frame.html", { destination: "iframe" }),
    ).toBeUndefined();
    expect(
      await worker.go("/termix/assets/app.js", {
        mode: "no-cors",
        destination: "script",
      }),
    ).toBeUndefined();
    expect(worker.net).not.toHaveBeenCalled();
  });

  it("uses the words and colors the app last sent, and nothing else", async () => {
    await worker.fire("message", {
      data: {
        type: "termix:words",
        lang: "de",
        words: { downTitle: "Server nicht erreichbar <b>", nope: "x" },
        colors: { content: "#101010", fg: "red;}</style><script>" },
      },
    });
    worker.net.mockRejectedValue(new TypeError("failed"));
    const text = await (await worker.go("/termix/"))!.text();
    expect(text).toContain('<html lang="de">');
    expect(text).toContain("Server nicht erreichbar &lt;b&gt;");
    expect(text).toContain("background:#101010");
    expect(text).not.toContain("</style><script>");
    expect([...worker.stored.keys()]).toEqual(["/termix/__termix/words"]);
  });
});

const data = (value: unknown) => ({ data: { json: () => value } });

describe("push", () => {
  it("shows the alert", async () => {
    await worker.fire(
      "push",
      data({ id: 4, title: "Disk full", body: "90%", severity: "critical" }),
    );
    expect(worker.self.registration.showNotification).toHaveBeenCalledWith(
      "Disk full",
      expect.objectContaining({
        body: "90%",
        tag: "termix-alert-4",
        requireInteraction: true,
        data: { id: 4 },
      }),
    );
  });

  it.each([
    ["hidden", data({ id: 4, hidden: true })],
    ["empty", { data: null }],
    [
      "unreadable",
      {
        data: {
          json: () => {
            throw new Error("no");
          },
        },
      },
    ],
  ])("still says something when %s", async (_name, event) => {
    await worker.fire("push", event);
    expect(worker.self.registration.showNotification).toHaveBeenCalledWith(
      "Termix",
      expect.objectContaining({ body: "You have a new alert" }),
    );
  });
});

describe("a clicked notification", () => {
  const click = (id: number | null) => ({
    notification: { close: vi.fn(), data: { id } },
  });

  it("brings the open app to the alert", async () => {
    const focus = vi.fn(async () => {});
    const postMessage = vi.fn();
    worker.self.clients.matchAll.mockResolvedValue([
      { url: `${ORIGIN}/termix/?view=terminal`, postMessage: vi.fn() },
      { url: `${ORIGIN}/termix/`, postMessage, focus },
    ]);
    await worker.fire("notificationclick", click(9));
    expect(postMessage).toHaveBeenCalledWith({
      type: "termix:open",
      open: "alerts",
      alert: 9,
    });
    expect(focus).toHaveBeenCalled();
    expect(worker.self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("opens the app when it is closed", async () => {
    await worker.fire("notificationclick", click(9));
    expect(worker.self.clients.openWindow).toHaveBeenCalledWith(
      "/termix/?open=alerts&alert=9",
    );
  });
});
