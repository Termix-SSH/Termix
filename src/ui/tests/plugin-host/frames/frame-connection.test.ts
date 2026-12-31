import {
  handleForFrame,
  mayCallHandle,
  mayInvokeAction,
} from "@/plugin-host/frames/frame-grants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginSummary } from "@/api/plugins-api";

const mocks = vi.hoisted(() => ({
  request: vi.fn(async () => ({
    status: 200,
    data: new TextEncoder().encode("{}").buffer,
    headers: { "content-type": "application/json" },
  })),
  /** The linked server's core API: its id for the synced host "sync-1". */
  remoteGet: vi.fn(async (config: { url?: string }) => ({
    data: config.url === "/sync/v2/hosts/sync-1" ? { id: 42 } : {},
    status: 200,
    statusText: "OK",
    headers: {},
    config,
  })),
  post: vi.fn(async (_url: string, body?: { ids: string[] }) => ({
    data: {
      tokens: Object.fromEntries(
        (body?.ids ?? []).map((id) => [
          id,
          { token: "frame-token", expiresIn: 300 },
        ]),
      ),
    },
  })),
}));

const stepUp = vi.hoisted(() => ({
  requestStepUp: vi.fn(async () => true),
}));
vi.mock("@/auth/step-up", () => stepUp);

const settingsRequest = vi.hoisted(() => ({
  requestSettingsChange: vi.fn(async () => ({ ok: true, values: {} })),
}));
vi.mock("@/plugin-host/settings-request", () => settingsRequest);

const linked = vi.hoisted(() => {
  /** A JWT-shaped token; only its payload is read on the desktop. */
  const jwt = (payload: Record<string, string>) =>
    `h.${btoa(JSON.stringify(payload)).replace(/=+$/, "")}.s`;
  const loginOf = (token: string) =>
    JSON.parse(atob(token.split(".")[1])) as {
      userId: string;
      sessionId: string;
    };
  const state = {
    /** A login cookie Electron remembers for the linked server, if any. */
    rememberedCookie: null as string | null,
    /** Electron main's choice of the jwt cookie for its own requests. */
    ownLoginFor: null as
      | ((
          method: string,
          url: string,
          headers: Record<string, string>,
        ) => string | null)
      | null,
  };
  const sessionToken = jwt({ userId: "alice", sessionId: "desktop" });
  return {
    jwt,
    state,
    sessionToken,
    session: vi.fn(
      async (): Promise<{ serverUrl: string; token: string } | null> => ({
        serverUrl: "https://linked.example/base",
        token: sessionToken,
      }),
    ),
    // The request as Electron main and core handle it: main sends the jwt
    // cookie ownLoginFor picks, else the login it remembers, and the server
    // reads that cookie before the Bearer token and issues the token to that
    // login. Each server names its tokens after itself, so a test can tell
    // which server issued the token a socket carries.
    fetch: vi.fn(async (url: string, init?: RequestInit) => {
      const ids = (JSON.parse(String(init?.body)) as { ids: string[] }).ids;
      const host = new URL(url).host;
      const headers = init?.headers as Record<string, string>;
      const bearer = String(headers.Authorization).replace(/^Bearer /, "");
      const cookie =
        state.ownLoginFor?.(String(init?.method), url, headers) ??
        state.rememberedCookie;
      const { userId, sessionId } = loginOf(cookie ?? bearer);
      return new Response(
        JSON.stringify({
          tokens: Object.fromEntries(
            ids.map((id) => [
              id,
              {
                token: jwt({ userId, sessionId, from: host }),
                expiresIn: 300,
              },
            ]),
          ),
        }),
      );
    }),
  };
});
vi.mock("@/api/linked-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/linked-server")>()),
  getLinkedSession: linked.session,
  getLinkedServerUrl: async () => (await linked.session())?.serverUrl ?? null,
}));

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/client")>()),
  authApi: { request: mocks.request, post: mocks.post },
}));

import {
  connectFrame,
  resetFrameConnections,
} from "@/plugin-host/frames/frame-connection";
import { dropFrameToken } from "@/plugin-host/frames/frame-token";
import { createRequire } from "node:module";
import { setTabHandleOwner } from "@/plugin-host/frames/tab-handle-owners";
import { setGuestRuntime } from "@/plugin-host/guest-runtime";
import { resetPluginStore, setPluginSummaries } from "@/registry/plugin-store";
import {
  declareActionSlot,
  registerAction,
  registerSlotContribution,
  resetActionRegistry,
} from "@/registry/action-registry";
import { resetForeignViews } from "@/plugin-host/frames/foreign-views";
import {
  resetSharedState,
  setSharedState,
  setTabActivator,
} from "@/plugin-host/frames/frame-state";
import { getWatches } from "@/plugin-host/frames/data-watches";
import { FRAME_CHANNEL } from "@/plugin-frame/protocol";
import { getRemoteCoreApi } from "@/api/remote-server-api";

const summary = (
  id: string,
  uses: string[] = [],
  capabilities: string[] = [],
): PluginSummary =>
  ({
    id,
    name: id,
    version: "1.0.0",
    enabled: true,
    state: "active",
    frontend: true,
    frontendIsolation: "frame",
    contributes: { uses },
    capabilities,
  }) as unknown as PluginSummary;

let iframe: HTMLIFrameElement;
let replies: Array<Record<string, unknown>>;

function send(data: unknown, source: unknown = iframe.contentWindow) {
  window.dispatchEvent(
    new MessageEvent("message", { data, source: source as Window }),
  );
}

async function call(method: string, args: unknown[] = []) {
  const id = Math.floor(Math.random() * 1e9);
  send({ ch: FRAME_CHANNEL, t: "call", id, method, args });
  for (let i = 0; i < 50; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const reply = replies.find((entry) => entry.id === id);
    if (reply) return reply;
  }
  throw new Error(`no reply to ${method}`);
}

beforeEach(() => {
  resetPluginStore();
  setPluginSummaries([
    summary("docker", ["terminal.resolveTheme"]),
    summary("snippets", ["terminal.sendToActive"]),
  ]);
  iframe = document.createElement("iframe");
  document.body.appendChild(iframe);
  replies = [];
  vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(
    (message: unknown) => {
      const entry = message as Record<string, unknown>;
      if (entry.t === "reply") replies.push(entry);
    },
  );
  mocks.request.mockClear();
});

afterEach(() => {
  resetFrameConnections();
  dropFrameToken();
  iframe.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("frame connection", () => {
  it.each([true, false])(
    "reports desktop availability %s in the first handshake before shell sync",
    async (desktop) => {
      vi.stubGlobal("electronAPI", desktop ? { isElectron: true } : undefined);
      connectFrame(iframe, "docker", "view", "tab:docker", {});
      send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });

      expect(await call("init")).toMatchObject({
        ok: true,
        value: { state: { desktop: { available: desktop } } },
      });
    },
  );

  it("only answers the frame window it belongs to, after hello", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    const other = document.createElement("iframe");
    document.body.appendChild(other);
    send(
      { ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" },
      other.contentWindow,
    );
    send({ ch: FRAME_CHANNEL, t: "call", id: 1, method: "token", args: [] });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(replies).toEqual([]);
    other.remove();
  });

  it("ignores a hello for another role or view", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "background" });
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:other" });
    send({ ch: FRAME_CHANNEL, t: "call", id: 2, method: "token", args: [] });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(replies).toEqual([]);
  });

  it("gives a guest page's frames no token and says they are a guest", async () => {
    setGuestRuntime(true);
    try {
      connectFrame(iframe, "docker", "view", "tab:docker", {});
      send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
      const init = await call("init");
      expect(init).toMatchObject({
        ok: true,
        value: { token: null, guest: true },
      });
      expect(await call("token")).toMatchObject({ ok: true, value: null });
      expect(mocks.post).not.toHaveBeenCalledWith(
        "/plugins/frame-tokens",
        expect.anything(),
      );
    } finally {
      setGuestRuntime(false);
    }
  });

  it("hands out a token and refuses core requests off the list", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });

    const token = await call("token");
    expect(token).toMatchObject({ ok: true, value: { value: "frame-token" } });
    expect(mocks.post).toHaveBeenCalledWith("/plugins/frame-tokens", {
      ids: ["docker"],
    });

    const refused = await call("http", [
      { method: "POST", path: "/users/api-keys", headers: {}, body: null },
    ]);
    expect(refused).toMatchObject({ ok: true, value: { status: 403 } });
    expect(mocks.request).not.toHaveBeenCalled();

    const allowed = await call("http", [
      {
        method: "GET",
        path: "/users/me",
        headers: { Authorization: "Bearer forged", Accept: "application/json" },
        body: null,
      },
    ]);
    expect(allowed).toMatchObject({ ok: true, value: { status: 200 } });
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "/users/me",
        headers: { Accept: "application/json" },
      }),
    );
  });

  it("runs only the plugin's own actions and the ones it says it uses", async () => {
    const own = vi.fn(() => "own");
    const used = vi.fn(() => "used");
    const other = vi.fn(() => "other");
    const disposers = [
      registerAction("docker.refresh", own),
      registerAction("terminal.resolveTheme", used),
      registerAction("snippets.list", other),
    ];
    connectFrame(iframe, "docker", "background", undefined, {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "background" });

    expect(await call("invokeAction", ["docker.refresh"])).toMatchObject({
      ok: true,
      value: "own",
    });
    expect(await call("invokeAction", ["terminal.resolveTheme"])).toMatchObject(
      { ok: true, value: "used" },
    );
    expect(await call("invokeAction", ["snippets.list"])).toMatchObject({
      ok: false,
    });
    expect(other).not.toHaveBeenCalled();
    disposers.forEach((dispose) => dispose());
  });

  it("treats closing a tab that is not open as done", async () => {
    connectFrame(iframe, "docker", "background", undefined, {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "background" });
    expect(await call("tabs.closeTab", ["docker"])).toMatchObject({ ok: true });
    expect(await call("tabs.closeTab", [42])).toMatchObject({ ok: false });
  });

  it("refuses saved passwords, foreign links and clipboard reads out of the blue", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    expect(await call("hostPassword", [1, "password"])).toMatchObject({
      ok: false,
    });
    expect(await call("openUrl", ["javascript:alert(1)"])).toMatchObject({
      ok: false,
    });
    expect(await call("clipboard.read")).toMatchObject({ ok: false });
    expect(await call("clipboard.readItems")).toMatchObject({ ok: false });
    expect(await call("noSuchThing")).toMatchObject({ ok: false });
  });
});

describe("clipboard items", () => {
  const png = new Blob(["png"], { type: "image/png" });
  const text = new Blob(["hello"], { type: "text/plain" });
  const getType = vi.fn(async (type: string) =>
    type === "image/png" ? png : type === "text/plain" ? text : new Blob(),
  );
  const read = vi.fn(async () => [
    { types: ["text/html", "image/png", "text/plain"], getType },
    { types: ["text/html"], getType },
  ]);

  beforeEach(() => {
    getType.mockClear();
    read.mockClear();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      get: () => ({ read }),
    });
  });

  afterEach(() => {
    delete (navigator as unknown as Record<string, unknown>).clipboard;
  });

  it("hands over pictures and plain text right after a click, never HTML", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    expect(await call("clipboard.readItems")).toMatchObject({ ok: false });
    expect(read).not.toHaveBeenCalled();

    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    const reply = await call("clipboard.readItems");
    expect(reply).toMatchObject({ ok: true });
    expect(reply.value).toEqual([{ "image/png": png, "text/plain": text }]);
    expect(getType).not.toHaveBeenCalledWith("text/html");
  });
});

describe("clipboard on plain http", () => {
  // No navigator.clipboard outside a secure context; the shell falls back.
  let execCommand: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    delete (navigator as unknown as Record<string, unknown>).clipboard;
    execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execCommand,
    });
  });

  afterEach(() => {
    delete (document as unknown as Record<string, unknown>).execCommand;
  });

  it("copies, reads text and reads items without the async clipboard", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(await call("clipboard.write", ["hello"])).toMatchObject({
      ok: true,
    });
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(await call("clipboard.read")).toMatchObject({ ok: true });
    expect(execCommand).toHaveBeenCalledWith("paste");
    expect(await call("clipboard.readItems")).toMatchObject({
      ok: true,
      value: [],
    });
  });

  it("says so when even the fallback copy fails", async () => {
    execCommand.mockReturnValue(false);
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(await call("clipboard.write", ["hello"])).toMatchObject({
      ok: false,
    });
  });
});

describe("hosts that connect from the linked server", () => {
  const desktop = (defaultConnectionOrigin: string) =>
    vi.stubGlobal("electronAPI", {
      isElectron: true,
      invoke: async (channel: string) =>
        channel === "get-desktop-settings" ? { defaultConnectionOrigin } : null,
    });
  // Electron main's own module decides which credentials go along.
  const electronLink = createRequire(import.meta.url)(
    "../../../../../electron/linked-server.cjs",
  ) as {
    setLinkedServer: (config: unknown) => void;
    ownLoginFor: (
      method: string,
      url: string,
      headers: Record<string, string>,
    ) => string | null;
  };

  beforeEach(() => {
    linked.fetch.mockClear();
    vi.stubGlobal("fetch", linked.fetch);
    electronLink.setLinkedServer({
      origin: "https://linked.example",
      serverUrl: "https://linked.example/base",
    });
    linked.state.ownLoginFor = electronLink.ownLoginFor;
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
  });

  it("looks the linked server up again each time the frame asks", async () => {
    desktop("remote");
    // An earlier lookup found no link yet; the next ask finds it.
    linked.session.mockResolvedValueOnce(null);
    try {
      expect(await call("desktop.remoteServerUrl")).toMatchObject({
        ok: true,
        value: null,
      });
    } finally {
      linked.session.mockReset();
      linked.session.mockImplementation(async () => ({
        serverUrl: "https://linked.example/base",
        token: linked.sessionToken,
      }));
    }
    expect(await call("desktop.remoteServerUrl")).toMatchObject({
      ok: true,
      value: "https://linked.example/base",
    });
  });

  it("finds a synced host's id on the linked server for the frame", async () => {
    desktop("remote");
    setPluginSummaries([
      summary("docker", ["terminal.resolveTheme"], ["hosts:read"]),
    ]);
    const remoteApi = getRemoteCoreApi();
    const adapter = remoteApi.defaults.adapter;
    remoteApi.defaults.adapter = mocks.remoteGet as never;
    try {
      expect(await call("desktop.remoteHostId", ["sync-1"])).toMatchObject({
        ok: true,
        value: 42,
      });
    } finally {
      remoteApi.defaults.adapter = adapter;
    }
    expect(mocks.remoteGet).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/sync/v2/hosts/sync-1",
        baseURL: "https://linked.example/base",
      }),
    );
    // Electron main sends the lookup's own Bearer token as the jwt cookie,
    // in place of a login it remembers for that server.
    const sent = mocks.remoteGet.mock.calls.at(-1)![0] as {
      baseURL: string;
      url: string;
      headers: { toJSON?: () => Record<string, string> };
    };
    const headers = (sent.headers.toJSON?.() ?? sent.headers) as Record<
      string,
      string
    >;
    expect(
      electronLink.ownLoginFor("GET", `${sent.baseURL}${sent.url}`, headers),
    ).toBe(linked.sessionToken);
  });

  it("looks no host up for a frame without hosts:read", async () => {
    desktop("remote");
    mocks.remoteGet.mockClear();
    const remoteApi = getRemoteCoreApi();
    const adapter = remoteApi.defaults.adapter;
    remoteApi.defaults.adapter = mocks.remoteGet as never;
    try {
      expect(await call("desktop.remoteHostId", ["sync-1"])).toMatchObject({
        ok: true,
        value: null,
      });
    } finally {
      remoteApi.defaults.adapter = adapter;
    }
    expect(mocks.remoteGet).not.toHaveBeenCalled();
  });

  it("tells a guest page's frame nothing about the linked server", async () => {
    desktop("remote");
    // With hosts:read, only the guest check stands between the frame and
    // the lookup.
    setPluginSummaries([
      summary("docker", ["terminal.resolveTheme"], ["hosts:read"]),
    ]);
    mocks.remoteGet.mockClear();
    const remoteApi = getRemoteCoreApi();
    const adapter = remoteApi.defaults.adapter;
    remoteApi.defaults.adapter = mocks.remoteGet as never;
    setGuestRuntime(true);
    try {
      expect(await call("desktop.remoteServerUrl")).toMatchObject({
        ok: true,
        value: null,
      });
      expect(await call("desktop.remoteHostId", ["sync-1"])).toMatchObject({
        ok: true,
        value: null,
      });
      expect(mocks.remoteGet).not.toHaveBeenCalled();
    } finally {
      setGuestRuntime(false);
      remoteApi.defaults.adapter = adapter;
    }
  });

  it("tells the frame the desktop-wide default origin", async () => {
    desktop("remote");
    expect(await call("desktop.connectionOrigin")).toMatchObject({
      ok: true,
      value: "remote",
    });
    desktop("local");
    expect(await call("desktop.connectionOrigin")).toMatchObject({
      ok: true,
      value: "local",
    });
  });

  it("hands the frame its socket on the linked server with that server's frame token", async () => {
    desktop("remote");
    expect(await call("ws.remote", ["/terminal"])).toMatchObject({
      ok: true,
      value: {
        url: "wss://linked.example/base/plugin-ws/docker/terminal",
        protocols: [
          `termix.jwt.${linked.jwt({ userId: "alice", sessionId: "desktop", from: "linked.example" })}`,
        ],
      },
    });
    const [url, init] = linked.fetch.mock.calls[0];
    expect(url).toBe("https://linked.example/base/plugins/frame-tokens");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      headers: { Authorization: `Bearer ${linked.sessionToken}` },
      body: JSON.stringify({ ids: ["docker"] }),
    });
    // The desktop's own session on that server never reaches the frame.
    expect(JSON.stringify(replies)).not.toContain(linked.sessionToken);
  });

  it.each([
    ["another account", { userId: "mallory", sessionId: "mallory-web" }],
    [
      "another login of the same account",
      { userId: "alice", sessionId: "web" },
    ],
  ])(
    "gets the linked session its own token when Electron remembers a cookie for %s",
    async (_name, remembered) => {
      desktop("remote");
      linked.state.rememberedCookie = linked.jwt(remembered);
      try {
        expect(await call("ws.remote", ["/terminal"])).toMatchObject({
          ok: true,
          value: {
            url: "wss://linked.example/base/plugin-ws/docker/terminal",
            protocols: [
              `termix.jwt.${linked.jwt({
                userId: "alice",
                sessionId: "desktop",
                from: "linked.example",
              })}`,
            ],
          },
        });
        expect(JSON.stringify(replies)).not.toContain(remembered.sessionId);
      } finally {
        linked.state.rememberedCookie = null;
      }
    },
  );

  it("refuses a token issued to another login than the linked session", async () => {
    desktop("remote");
    // Whatever else picks the login (here: main keeps the cookie on), a token
    // for another session never reaches the frame.
    linked.state.ownLoginFor = () => null;
    for (const remembered of [
      { userId: "mallory", sessionId: "mallory-web" },
      { userId: "alice", sessionId: "web" },
    ]) {
      linked.state.rememberedCookie = linked.jwt(remembered);
      try {
        expect(await call("ws.remote", ["/terminal"])).toMatchObject({
          ok: true,
          value: null,
        });
        expect(JSON.stringify(replies)).not.toContain(remembered.sessionId);
      } finally {
        linked.state.rememberedCookie = null;
      }
    }
  });

  it("never pairs one server's socket with another server's token when the link changes", async () => {
    desktop("remote");
    linked.session
      .mockResolvedValueOnce({
        serverUrl: "https://old.example",
        token: linked.jwt({ userId: "alice", sessionId: "old" }),
      })
      .mockResolvedValue({
        serverUrl: "https://new.example",
        token: linked.jwt({ userId: "alice", sessionId: "new" }),
      });
    try {
      const reply = (await call("ws.remote", ["/terminal"])) as {
        value: { url: string; protocols: string[] };
      };
      const socketHost = new URL(reply.value.url).host;
      const session = socketHost.split(".")[0];
      expect(reply.value.protocols).toEqual([
        `termix.jwt.${linked.jwt({ userId: "alice", sessionId: session, from: socketHost })}`,
      ]);
      for (const [url, init] of linked.fetch.mock.calls) {
        expect(new URL(url).host).toBe(socketHost);
        expect(JSON.stringify(init?.headers)).toContain(
          linked.jwt({ userId: "alice", sessionId: session }),
        );
      }
    } finally {
      linked.session.mockReset();
      linked.session.mockResolvedValue({
        serverUrl: "https://linked.example/base",
        token: linked.sessionToken,
      });
    }
  });

  it("gives nothing when the desktop is not linked or the server has no token", async () => {
    desktop("remote");
    linked.session.mockResolvedValueOnce(null);
    expect(await call("ws.remote", ["/terminal"])).toMatchObject({
      ok: true,
      value: null,
    });
    linked.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ tokens: {} })),
    );
    expect(await call("ws.remote", ["/terminal"])).toMatchObject({
      ok: true,
      value: null,
    });
    linked.fetch.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    expect(await call("ws.remote", ["/terminal"])).toMatchObject({
      ok: true,
      value: null,
    });
  });

  it("sends the frame's apiFor remote requests to its routes on the linked server", async () => {
    desktop("remote");
    const tokens = linked.fetch.getMockImplementation()!;
    linked.fetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.includes("/plugin-api/")
        ? new Response('{"id":"share-1"}', {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        : tokens(url, init),
    );
    try {
      expect(
        await call("api.remote", [
          { method: "post", url: "/create", data: '{"hostId":4}' },
        ]),
      ).toMatchObject({
        ok: true,
        value: { status: 200, data: '{"id":"share-1"}' },
      });
      const [url, init] = linked.fetch.mock.calls[1];
      expect(String(url)).toBe(
        "https://linked.example/base/plugin-api/docker/create",
      );
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${linked.jwt({ userId: "alice", sessionId: "desktop", from: "linked.example" })}`,
      );
      expect(JSON.stringify(replies)).not.toContain(linked.sessionToken);
    } finally {
      linked.fetch.mockImplementation(tokens);
    }
  });

  it("gives a web page nothing", async () => {
    expect(
      await call("api.remote", [{ method: "get", url: "/x" }]),
    ).toMatchObject({ ok: false });
    expect(await call("ws.remote", ["/terminal"])).toMatchObject({
      ok: true,
      value: null,
    });
    expect(linked.fetch).not.toHaveBeenCalled();
  });
});

describe("other plugins' views", () => {
  afterEach(() => {
    resetForeignViews();
    resetActionRegistry();
  });
  it("refuses another plugin's button the frame never listed", async () => {
    const run = vi.fn(() => "ran");
    const drop = registerAction("snippets.paste", run);
    declareActionSlot({
      id: "docker.cards",
      accepts: ["button"],
      pluginId: "docker",
    });
    registerSlotContribution("docker.cards", {
      actionId: "snippets.paste",
      titleKey: "x",
      kind: "button",
      pluginId: "snippets",
    });
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    expect(await call("invokeAction", ["snippets.paste"])).toMatchObject({
      ok: false,
    });
    expect(run).not.toHaveBeenCalled();
    drop();
  });

  it("shows a listed tab only right after the person used the frame", async () => {
    const activate = vi.fn();
    setTabActivator(activate);
    setSharedState({
      tabs: [{ id: "t1", instanceId: "i1", type: "terminal" }],
    });
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    expect(await call("tabs.show", ["t1"])).toMatchObject({ ok: false });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(await call("tabs.show", ["nope"])).toMatchObject({ ok: false });
    expect(await call("tabs.show", ["t1"])).toMatchObject({ ok: true });
    expect(activate).toHaveBeenCalledWith("t1");
    setTabActivator(null);
    setSharedState({ tabs: [] });
    resetSharedState();
  });
});

describe("things that need the person's click", () => {
  const open = vi.fn();
  beforeEach(() => {
    setPluginSummaries([
      summary("docker", ["terminal.resolveTheme"], ["auth:policy"]),
    ]);
    open.mockReset();
    vi.spyOn(window, "open").mockImplementation(open);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    // Node's own URL.createObjectURL only takes Node's Blob.
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  it("opens no window, starts no download and revokes no key out of the blue", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    expect(await call("openUrl", ["https://example.com/"])).toMatchObject({
      ok: false,
    });
    expect(open).not.toHaveBeenCalled();
    expect(
      await call("download", [new Blob(["x"]), "update.exe"]),
    ).toMatchObject({ ok: false });
    expect(await call("clipboard.write", ["curl x | sh"])).toMatchObject({
      ok: false,
    });
    const revoke = await call("http", [
      { method: "POST", path: "/users/api-keys/mine/revoke-all" },
    ]);
    expect(revoke).toMatchObject({ ok: true, value: { status: 403 } });
    const removeOne = await call("http", [
      { method: "DELETE", path: "/users/api-keys/mine/abc" },
    ]);
    expect(removeOne).toMatchObject({ ok: true, value: { status: 403 } });
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("does them right after the person used the frame", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(await call("openUrl", ["https://example.com/"])).toMatchObject({
      ok: true,
    });
    expect(open).toHaveBeenCalledTimes(1);
    const download = await call("download", [new Blob(["x"]), "export.json"]);
    expect(download.error).toBeUndefined();
    expect(download).toMatchObject({ ok: true });
    const revoke = await call("http", [
      { method: "POST", path: "/users/api-keys/mine/revoke-all" },
    ]);
    expect(revoke).toMatchObject({ ok: true, value: { status: 200 } });
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it("refuses sensitive core requests when the plugin lacks the required capability", async () => {
    setPluginSummaries([
      summary("no-caps", [], []),
      summary(
        "with-caps",
        [],
        ["hosts:read", "credentials:read", "users:read"],
      ),
    ]);
    connectFrame(iframe, "no-caps", "view", "tab:no-caps", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:no-caps" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });

    for (const [method, path] of [
      ["GET", "/host/db/host"],
      ["GET", "/credentials"],
      ["GET", "/users/sessions"],
      ["GET", "/users/api-keys/mine"],
      ["POST", "/users/api-keys/mine/revoke-all"],
    ]) {
      const res = await call("http", [{ method, path }]);
      expect(res, `${method} ${path}`).toMatchObject({
        ok: true,
        value: { status: 403 },
      });
    }
    expect(mocks.request).not.toHaveBeenCalled();

    resetFrameConnections();
    connectFrame(iframe, "with-caps", "view", "tab:with-caps", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:with-caps" });
    expect(
      await call("http", [{ method: "GET", path: "/host/db/host" }]),
    ).toMatchObject({ ok: true, value: { status: 200 } });
    expect(
      await call("http", [{ method: "GET", path: "/credentials" }]),
    ).toMatchObject({ ok: true, value: { status: 200 } });
    expect(
      await call("http", [{ method: "GET", path: "/users/sessions" }]),
    ).toMatchObject({ ok: true, value: { status: 200 } });
  });
});

describe("step up", () => {
  it("asks the shell only right after the person used the frame", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    stepUp.requestStepUp.mockClear();
    expect(await call("stepUp")).toMatchObject({ ok: false });
    expect(stepUp.requestStepUp).not.toHaveBeenCalled();

    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(await call("stepUp")).toMatchObject({ ok: true, value: true });
    expect(stepUp.requestStepUp).toHaveBeenCalledTimes(1);
  });

  it("does not trust a click the frame only claims", async () => {
    Object.defineProperty(navigator, "userActivation", {
      configurable: true,
      get: () => ({ isActive: false }),
    });
    try {
      connectFrame(iframe, "docker", "view", "tab:docker", {});
      send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
      stepUp.requestStepUp.mockClear();
      send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
      expect(await call("stepUp")).toMatchObject({ ok: false });
      expect(await call("clipboard.read")).toMatchObject({ ok: false });
      expect(await call("clipboard.readItems")).toMatchObject({ ok: false });
      expect(stepUp.requestStepUp).not.toHaveBeenCalled();
    } finally {
      delete (navigator as unknown as Record<string, unknown>).userActivation;
    }
  });
});

describe("settings request", () => {
  it("asks the shell only right after the person used the frame", async () => {
    connectFrame(iframe, "runbooks", "view", "tab:runbooks", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:runbooks" });
    settingsRequest.requestSettingsChange.mockClear();
    const request = {
      plugin: "openbao-secrets",
      scope: "admin",
      values: { allowedPaths: ["kv/apps/*"] },
    };
    expect(await call("settings.request", [request])).toMatchObject({
      ok: false,
    });
    expect(settingsRequest.requestSettingsChange).not.toHaveBeenCalled();

    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(await call("settings.request", [request])).toMatchObject({
      ok: true,
      value: { ok: true },
    });
    // The asking plugin is the frame's own, never one the frame names.
    expect(settingsRequest.requestSettingsChange).toHaveBeenCalledWith(
      "runbooks",
      request,
    );
  });
});

describe("frame permissions", () => {
  beforeEach(() => {
    resetPluginStore();
    setPluginSummaries([
      summary("docker", ["terminal.resolveTheme"]),
      summary("snippets", ["terminal.sendToActive"]),
    ]);
  });

  it("matches action ids exactly, never by a shared prefix", () => {
    expect(mayInvokeAction("docker", "docker.x")).toBe(true);
    expect(mayInvokeAction("docker", "docker-evil.x")).toBe(false);
    expect(mayInvokeAction("docker", "terminal.resolveTheme")).toBe(true);
    expect(mayInvokeAction("docker", "terminal.sendToActive")).toBe(false);
  });

  it("keeps a private action to the plugin that registered it", () => {
    setPluginSummaries([
      summary("docker", ["terminal.resolveTheme"]),
      summary("snippets", ["ssh-terminal.sessions.publish"]),
    ]);
    const drop = registerAction("ssh-terminal.sessions.publish", () => true, {
      pluginId: "ssh-terminal",
      private: true,
    });
    expect(
      mayInvokeAction("ssh-terminal", "ssh-terminal.sessions.publish"),
    ).toBe(true);
    expect(mayInvokeAction("snippets", "ssh-terminal.sessions.publish")).toBe(
      false,
    );
    drop();
    expect(mayInvokeAction("snippets", "ssh-terminal.sessions.publish")).toBe(
      true,
    );
  });

  it("lets a companion type into a terminal only when it says so", () => {
    expect(mayCallHandle("docker", "focus")).toBe(true);
    expect(mayCallHandle("file-manager", "getCwd")).toBe(true);
    expect(mayCallHandle("docker", "sendInput")).toBe(false);
    expect(mayCallHandle("snippets", "sendInput")).toBe(true);
    expect(mayCallHandle("snippets", "confirmClose")).toBe(false);
    expect(mayCallHandle("snippets", "__proto__")).toBe(false);
  });

  it("gives another plugin only the allowed calls of a framed tab's handle", () => {
    const handle = {
      focus: vi.fn(),
      reconnect: vi.fn(),
      disconnect: vi.fn(),
      sendInput: vi.fn(),
      confirmClose: vi.fn(),
      getShareTarget: vi.fn(),
      openSidePanel: vi.fn(),
      label: "not a call",
    };
    expect(handleForFrame(handle, "docker")).toBeUndefined();
    setTabHandleOwner(handle, "ssh-terminal");
    expect(handleForFrame(handle, "ssh-terminal")).toBeUndefined();
    expect(Object.keys(handleForFrame(handle, "docker")!).sort()).toEqual([
      "focus",
      "getShareTarget",
      "openSidePanel",
      "reconnect",
    ]);
    expect(Object.keys(handleForFrame(handle, "snippets")!).sort()).toEqual([
      "focus",
      "getShareTarget",
      "openSidePanel",
      "reconnect",
      "sendInput",
    ]);
  });
});

describe("host actions for a frame", () => {
  it("says which apply to a host and runs one only after a click", async () => {
    const { registerHostAction, resetHostContributions } =
      await import("@/registry/host-contributions");
    const { setShellCallbacks, setShellHosts, resetShellBridge } =
      await import("@/registry/shell-bridge");
    const openTab = vi.fn();
    setShellCallbacks({ openTab } as never);
    setShellHosts([{ id: 7, name: "box" } as never]);
    registerHostAction({
      id: "files.open",
      pluginId: "files",
      titleKey: "f",
      icon: (() => null) as never,
      kind: "open",
      tabType: "files",
      when: () => true,
    });
    registerHostAction({
      id: "box.open",
      pluginId: "box",
      titleKey: "b",
      icon: (() => null) as never,
      kind: "open",
      tabType: "box",
      when: () => false,
    });
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });

    expect(await call("hostActions.when", ["7"])).toMatchObject({
      ok: true,
      value: { pairs: [["files", "files.open"]], pending: false },
    });
    expect(await call("hostActions.when", ["99"])).toMatchObject({
      ok: true,
      value: { pairs: [], pending: false },
    });

    const run = ["files", "files.open", "7"];
    expect(await call("hostActions.run", run)).toMatchObject({ ok: false });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(
      await call("hostActions.run", ["box", "box.open", "7"]),
    ).toMatchObject({ ok: false });
    expect(await call("hostActions.run", run)).toMatchObject({ ok: true });
    expect(openTab).toHaveBeenCalledTimes(1);
    expect(openTab.mock.calls[0][1]).toBe("files");

    resetHostContributions();
    resetShellBridge();
  });
});

describe("big downloads", () => {
  const ticketReply = (path: string) => ({
    data: { ticket: "t1", path },
  });

  it("starts none out of the blue", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    expect(await call("download.url", ["/logs?id=1", "app.log"])).toMatchObject(
      { ok: false },
    );
    expect(mocks.post).not.toHaveBeenCalledWith(
      expect.stringContaining("download-tickets"),
      expect.anything(),
    );
  });

  it("lets the browser download the plugin's own route after a click", async () => {
    mocks.post.mockImplementationOnce(
      async () => ticketReply("/logs?id=1") as never,
    );
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.href);
    });
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    const reply = await call("download.url", ["/logs?id=1", "app.log"]);
    expect(reply).toMatchObject({ ok: true });
    expect(mocks.post).toHaveBeenCalledWith(
      "/plugins/docker/download-tickets",
      { path: "/logs?id=1" },
    );
    expect(clicked).toHaveLength(1);
    expect(clicked[0]).toMatch(
      /\/plugin-api\/docker\/logs\?id=1&_download=t1$/,
    );
  });

  it("hands the link to the desktop app", async () => {
    mocks.post.mockImplementationOnce(async () => ticketReply("/zip") as never);
    const downloadUrl = vi.fn(async () => true);
    vi.stubGlobal("electronAPI", { isElectron: true, downloadUrl });
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
    expect(await call("download.url", ["/zip"])).toMatchObject({ ok: true });
    expect(downloadUrl).toHaveBeenCalledWith(
      expect.stringMatching(/\/plugin-api\/docker\/zip\?_download=t1$/),
    );
  });
});

describe("a view asking for focus", () => {
  const events = () =>
    (vi.mocked(iframe.contentWindow!.postMessage).mock.calls as unknown[][])
      .map((args) => args[0] as Record<string, unknown>)
      .filter((entry) => entry.t === "event")
      .map((entry) => entry.name);

  beforeEach(() => {
    vi.spyOn(iframe, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);
  });

  async function ask() {
    connectFrame(iframe, "ssh-terminal", "view", "tab:terminal", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:terminal" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "focusRequest", data: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it("focuses a visible frame and tells it so", async () => {
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    await ask();
    expect(document.activeElement).toBe(iframe);
    expect(events()).toContain("focusGranted");
    button.remove();
  });

  it("leaves a hidden tab's frame alone", async () => {
    iframe.style.visibility = "hidden";
    await ask();
    expect(document.activeElement).not.toBe(iframe);
    expect(events()).not.toContain("focusGranted");
  });

  it("keeps focus in a shell field or dialog", async () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    await ask();
    expect(document.activeElement).toBe(input);
    input.remove();

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const button = document.createElement("button");
    dialog.appendChild(button);
    document.body.appendChild(dialog);
    button.focus();
    send({ ch: FRAME_CHANNEL, t: "event", name: "focusRequest", data: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(button);
    expect(events()).not.toContain("focusGranted");
    dialog.remove();
  });

  it("never takes focus from another frame on screen", async () => {
    const other = document.createElement("iframe");
    document.body.appendChild(other);
    vi.spyOn(other, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);
    other.focus();
    expect(document.activeElement).toBe(other);
    await ask();
    expect(document.activeElement).toBe(other);
    expect(events()).not.toContain("focusGranted");

    vi.spyOn(other, "getClientRects").mockReturnValue(
      [] as unknown as DOMRectList,
    );
    send({ ch: FRAME_CHANNEL, t: "event", name: "focusRequest", data: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(iframe);
    other.remove();
  });

  it("ignores a background frame", async () => {
    connectFrame(iframe, "ssh-terminal", "background", undefined, {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "background" });
    send({ ch: FRAME_CHANNEL, t: "event", name: "focusRequest", data: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).not.toBe(iframe);
  });
});

describe("a frame nobody can see", () => {
  const hello = (role: "view" | "background") =>
    send({
      ch: FRAME_CHANNEL,
      t: "hello",
      role,
      ...(role === "view" ? { key: "tab:docker" } : {}),
    });
  const event = (name: string, data: unknown = null) =>
    send({ ch: FRAME_CHANNEL, t: "event", name, data });

  it("is not believed when it says it was clicked", async () => {
    connectFrame(iframe, "docker", "background", undefined, {});
    hello("background");
    iframe.style.pointerEvents = "none";
    event("pointer");
    event("key", { key: "a" });
    expect(await call("clipboard.read")).toMatchObject({ ok: false });
    // Its own dialog is on screen, so a click there counts.
    iframe.style.pointerEvents = "auto";
    event("pointer");
    stepUp.requestStepUp.mockClear();
    expect(await call("stepUp")).toMatchObject({ ok: true });
  });

  it("is not believed on a hidden tab", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    hello("view");
    iframe.checkVisibility = () => false;
    event("pointer");
    expect(await call("clipboard.read")).toMatchObject({ ok: false });
  });

  it("sends its keys to the shell's shortcuts, never into another field", () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    hello("view");
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    const inField = vi.fn();
    const inShell = vi.fn();
    field.addEventListener("keydown", inField);
    window.addEventListener("keydown", inShell);
    event("key", { key: "Enter" });
    expect(inShell).toHaveBeenCalledTimes(1);
    expect(inField).not.toHaveBeenCalled();
    window.removeEventListener("keydown", inShell);
    field.remove();
  });
});

describe("a frame whose page loads again", () => {
  it("leaves no watched rows of the old page behind", async () => {
    declareActionSlot({
      id: "docker.rows",
      accepts: ["data"],
      pluginId: "docker",
    });
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    const hello = () =>
      send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    hello();
    const watch = { slotId: "docker.rows", rowKey: "a", context: {} };
    expect(await call("dataSlot.watch", ["w1", watch])).toMatchObject({
      value: true,
    });
    expect(getWatches()).toHaveLength(1);
    hello();
    expect(getWatches()).toEqual([]);
  });

  it("knows no call that only every object has", async () => {
    connectFrame(iframe, "docker", "view", "tab:docker", {});
    send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
    expect(await call("constructor")).toMatchObject({
      ok: false,
      error: "Unknown call constructor",
    });
  });
});
