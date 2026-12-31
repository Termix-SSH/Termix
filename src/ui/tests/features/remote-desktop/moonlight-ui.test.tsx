import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/remote-desktop/index";
import { manifest as manifestJson } from "../../../../backend/features/remote-desktop/manifest.js";
import coreStrings from "@/locales/en.json";

const locales = coreStrings.features["remote-desktop"];
const TEXT = locales.hosts.moonlight;
const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  cleanup();
  await rendered?.deactivate();
  rendered = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const PC = {
  id: 5,
  name: "gaming",
  address: "10.0.0.9",
  port: 47989,
  paired: false,
  online: true,
};

type Reply = { data: unknown } | Error;
type Routes = Record<string, () => Reply>;

function apiFor(routes: Routes) {
  const respond = async (method: string, path: string) => {
    const reply = routes[`${method} ${path}`];
    if (!reply) return { data: { enabled: true } };
    const result = reply();
    if (result instanceof Error) throw result;
    return result;
  };
  return {
    get: vi.fn((path: string) => respond("GET", path)),
    post: vi.fn((path: string, _body?: unknown) => respond("POST", path)),
  };
}

function refused(code: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error("Refused"), {
    response: { data: { error: "Refused", code, ...extra } },
  });
}

async function activate(
  routes: Routes,
  permissions = ["remote-desktop.sessions", "remote-desktop.moonlight"],
  settings: Record<string, unknown> = { enableMoonlight: true },
) {
  const api = apiFor(routes);
  rendered = await renderWithApp(plugin, {
    manifest,
    locales,
    permissions,
    api: api as never,
    hosts: [
      {
        id: "1",
        name: "gaming",
        ip: "10.0.0.9",
        port: 22,
        pluginSettings: { "remote-desktop": settings },
      },
    ] as never,
  });
  await waitFor(() =>
    expect(rendered!.registered.hostEditorSections()).toContain("moonlight"),
  );
  return api;
}

/** The section, and the settings a change writes. */
function section(settings: Record<string, unknown>) {
  const form = {
    ip: "10.0.0.9",
    pluginSettings: {
      "remote-desktop": { enableMoonlight: true, ...settings },
    },
    protocolAuth: {},
  };
  let current = form;
  const saved: Record<string, unknown> = {};
  rendered!.renderHostEditorSection("moonlight", {
    form,
    updateForm: ((patch: (now: typeof form) => Partial<typeof form>) => {
      current = { ...current, ...patch(current) };
      Object.assign(saved, current.pluginSettings["remote-desktop"]);
    }) as never,
    protocols: { enableMoonlight: true },
  });
  return saved;
}

/** The native select a Select keeps beside its button. */
function select(label: string): HTMLSelectElement {
  return screen.getByLabelText(label).parentElement!.querySelector("select")!;
}
const option = (name: string) =>
  screen.findByRole("option", { name, hidden: true });

const list = (...hosts: unknown[]): Routes => ({
  "GET /moonlight/status": () => ({
    data: { configured: true, reachable: true },
  }),
  "GET /moonlight/hosts": () => ({ data: { hosts } }),
});

describe("Moonlight host form", () => {
  it.each([
    [
      { configured: false, reachable: false, code: "not-configured" },
      "notConfigured",
    ],
    [
      { configured: true, reachable: false, code: "bad-login" },
      "errorBadLogin",
    ],
    [
      { configured: true, reachable: false, code: "unreachable" },
      "errorUnreachable",
    ],
  ] as const)("says why there is no list: %j", async (status, key) => {
    await activate({ "GET /moonlight/status": () => ({ data: status }) });
    section({});
    expect(await screen.findByText(TEXT[key])).toBeTruthy();
    expect(screen.queryByText(TEXT.addPc)).toBeNull();
  });

  it("adds this host when Moonlight Web lacks it, and picks it", async () => {
    const api = await activate({
      ...list(),
      "POST /moonlight/hosts": () => ({ data: { host: PC } }),
    });
    const saved = section({ moonlightPort: 48000 });
    fireEvent.click(await screen.findByRole("button", { name: TEXT.addPc }));
    await waitFor(() => expect(saved.moonlightHostId).toBe(5));
    expect(api.post).toHaveBeenCalledWith("/moonlight/hosts", {
      address: "10.0.0.9",
      port: 48000,
    });
  });

  it("picks a PC from the list and forgets the other PC's app", async () => {
    await activate(list(PC, { ...PC, id: 6, name: "office", online: false }));
    const saved = section({ moonlightHostId: 6, moonlightAppId: 3 });
    await option("gaming (not paired)");
    expect(await option("office (offline)")).toBeTruthy();
    expect(screen.queryByText(TEXT.addPc)).toBeNull();
    fireEvent.change(select(TEXT.pc), {
      target: { value: "5" },
    });
    expect(saved.moonlightHostId).toBe(5);
    expect(saved.moonlightAppId).toBe(0);
  });

  it("keeps a saved PC and app it can not list right now", async () => {
    await activate({
      ...list({ ...PC, paired: true }),
      "GET /moonlight/hosts/5/apps": () => refused("refused"),
    });
    section({ moonlightHostId: 5, moonlightAppId: 42 });
    expect(await option("Saved app (42)")).toBeTruthy();
    cleanup();
    section({ moonlightHostId: 77 });
    expect(await option("Saved PC (77)")).toBeTruthy();
  });

  it("hides set up from users without the permission", async () => {
    await activate(list(PC), ["remote-desktop.sessions"]);
    section({ moonlightHostId: 5 });
    expect(await screen.findByText(TEXT.noSetUpAccess)).toBeTruthy();
    expect(screen.queryByRole("button", { name: TEXT.pair })).toBeNull();
  });

  it("shows the PIN, then the apps once Sunshine took it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let paired = false;
    await activate({
      ...list(),
      "GET /moonlight/hosts": () => ({ data: { hosts: [{ ...PC, paired }] } }),
      "POST /moonlight/hosts/5/pair": () => ({
        data: { id: "job-1", pin: "4321" },
      }),
      "GET /moonlight/pair/job-1": () => ({
        data: { state: paired ? "paired" : "waiting" },
      }),
      "GET /moonlight/hosts/5/apps": () => ({
        data: { apps: [{ id: 7, title: "Steam Big Picture" }] },
      }),
    });
    const saved = section({ moonlightHostId: 5 });
    fireEvent.click(await screen.findByRole("button", { name: TEXT.pair }));
    expect(await screen.findByText("PIN 4321")).toBeTruthy();
    expect(screen.getByText(TEXT.pinDesc)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText("PIN 4321")).toBeTruthy();
    paired = true;
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await option("Steam Big Picture");
    expect(screen.queryByText("PIN 4321")).toBeNull();
    fireEvent.change(select(TEXT.app), {
      target: { value: "7" },
    });
    expect(saved.moonlightAppId).toBe(7);
  });

  it.each([
    ["failed", TEXT.pairFailed],
    ["expired", TEXT.pairExpired],
  ])("says when pairing %s and offers it again", async (state, text) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await activate({
      ...list(PC),
      "POST /moonlight/hosts/5/pair": () => ({
        data: { id: "job-1", pin: "4321" },
      }),
      "GET /moonlight/pair/job-1": () => ({ data: { state } }),
    });
    section({ moonlightHostId: 5 });
    fireEvent.click(await screen.findByRole("button", { name: TEXT.pair }));
    await screen.findByText("PIN 4321");
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByRole("button", { name: TEXT.pair })).toBeTruthy();
  });

  it("keeps bitrate, frame rate and transport under Advanced", async () => {
    await activate(list({ ...PC, paired: true }));
    const saved = section({ moonlightHostId: 5, moonlightTransport: "webrtc" });
    const bitrate = await screen.findByLabelText(TEXT.bitrate);
    expect(bitrate.closest("details")!.open).toBe(false);
    fireEvent.change(bitrate, { target: { value: "15000" } });
    fireEvent.change(screen.getByLabelText(TEXT.fps), {
      target: { value: "30" },
    });
    const transport = select(TEXT.transport);
    expect(transport.value).toBe("webrtc");
    fireEvent.change(transport, { target: { value: "websocket" } });
    expect(saved).toMatchObject({
      moonlightBitrate: 15000,
      moonlightFps: 30,
      moonlightTransport: "websocket",
    });
  });
});

describe("Moonlight tab", () => {
  const PATH = "/moonlight/web/T1/stream.html?hostId=5&appId=7";
  const LAUNCH: Routes = {
    "POST /moonlight/launch/1": () => ({
      data: { proxyUrl: PATH, url: "http://ml.internal/", app: "Desktop" },
    }),
  };

  const tab = () =>
    rendered!.renderTab("moonlight", {
      host: { id: 1, name: "gaming" } as never,
      tab: { id: 1, type: "moonlight" } as never,
      isVisible: true,
    });
  const frame = () =>
    waitFor(() => {
      const found = document.querySelector("iframe");
      expect(found).toBeTruthy();
      return found!;
    });

  it("frames the stream in a sandbox without the shell's origin", async () => {
    await activate(LAUNCH);
    tab();
    const found = await frame();
    expect(found.getAttribute("sandbox")).toBe(
      "allow-scripts allow-forms allow-pointer-lock",
    );
    expect(found.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(found.getAttribute("allow")).not.toContain("microphone");
    // Through Termix, never the Moonlight Web server's own address.
    const url = new URL(found.src);
    expect(url.origin).toBe(location.origin);
    expect(url.pathname + url.search).toMatch(
      /\/plugin-api\/remote-desktop\/moonlight\/web\/T1\/stream\.html\?hostId=5&appId=7$/,
    );
  });

  it("has full screen and disconnect, and reconnects with a new launch", async () => {
    const api = await activate(LAUNCH);
    tab();
    fireEvent.load(await frame());
    const strings = locales.remoteDesktop.toolbar;
    expect(
      screen.getByRole("button", { name: strings.fullScreen }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: strings.items.paste }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: strings.disconnect }));
    expect(
      await screen.findByText(locales.remoteDesktop.disconnected),
    ).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /reconnect/i }));
    await frame();
    const launches = api.post.mock.calls.filter(([path]) =>
      path.startsWith("/moonlight/launch/"),
    );
    expect(launches).toHaveLength(2);
  });

  it("lets go of the locked keys when the stream is over", async () => {
    const keyboard = {
      lock: vi.fn(async () => {}),
      unlock: vi.fn(),
    };
    Object.defineProperty(navigator, "keyboard", {
      configurable: true,
      value: keyboard,
    });
    try {
      await activate(LAUNCH);
      tab();
      const found = await frame();
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: found.contentWindow,
            origin: "null",
            data: { type: "REQUEST_KEYBOARD_LOCK", keys: ["Escape"] },
          }),
        );
      });
      expect(keyboard.lock).toHaveBeenCalledTimes(1);
      expect(keyboard.unlock).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", {
          name: locales.remoteDesktop.toolbar.disconnect,
        }),
      );
      expect(keyboard.unlock).toHaveBeenCalledTimes(1);
    } finally {
      delete (navigator as { keyboard?: unknown }).keyboard;
    }
  });

  it("says the stream ended when its page leaves", async () => {
    await activate(LAUNCH);
    tab();
    const found = await frame();
    fireEvent.load(found);
    expect(screen.queryByText(TEXT.ended)).toBeNull();
    fireEvent.load(found);
    expect(await screen.findByText(TEXT.ended)).toBeTruthy();
  });

  it("says in plain words when the browser can not play H.264", async () => {
    await activate(LAUNCH);
    tab();
    await frame();
    expect(await screen.findByText(TEXT.noH264)).toBeTruthy();
  });

  it("hides the bar when the host turned it off", async () => {
    await activate(LAUNCH, undefined, {
      enableMoonlight: true,
      enableToolbar: false,
    });
    tab();
    await frame();
    expect(document.querySelector("[data-remote-toolbar]")).toBeNull();
  });

  it.each([
    ["not-paired", TEXT.errorNotPaired],
    ["not-linked", TEXT.errorNotLinked],
    ["offline", TEXT.errorOffline],
    ["recording-required", TEXT.errorRecordingRequired],
  ])("shows a plain message for %s", async (code, text) => {
    await activate({ "POST /moonlight/launch/1": () => refused(code) });
    tab();
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("offers Request access when a host needs approval", async () => {
    await activate({
      "POST /moonlight/launch/1": () =>
        refused("access-required", { requestTab: "privileged-access" }),
    });
    tab();
    expect(
      await screen.findByRole("button", {
        name: locales.remoteDesktop.requestAccess,
      }),
    ).toBeTruthy();
  });
});
