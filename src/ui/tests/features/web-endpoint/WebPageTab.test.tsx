import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as manifestJson } from "../../../../backend/features/web-endpoint/manifest.js";
import coreStrings from "@/locales/en.json";

const api = vi.hoisted(() => ({
  launchPage: vi.fn(),
  openPageWindow: vi.fn(),
  signInToPage: vi.fn(),
}));
vi.mock("@/features/web-endpoint/api", async (original) => ({
  ...(await original<object>()),
  ...api,
}));

import * as plugin from "@/features/web-endpoint/index";
import { PAGE_SANDBOX } from "@/features/web-endpoint/frame-messages";

const TEXT = coreStrings.features["web-endpoint"];
const manifest = manifestJson as unknown as PluginManifest;
const NAS = {
  id: "nas",
  label: "NAS",
  scheme: "https",
  port: 5001,
  path: "/",
  access: "termix",
  render: "embedded",
};
const ROUTER = { ...NAS, id: "router", label: "Router", port: 443 };
const PAGE = {
  mode: "page",
  ticket: "t",
  url: "http://termix.test/plugin-api/web-endpoint/p/t",
  start: "/ui",
  origin: "local",
};

let rendered: RenderedPluginApp | null = null;
const open = vi.fn();

const host = (pages: unknown[], enableWebUi = true) => ({
  id: "1",
  name: "box",
  ip: "nas.elsewhere.test",
  port: 22,
  pluginSettings: {
    "web-endpoint": { enableWebUi, webUiConfig: { endpoints: pages } },
  },
});

async function app(pages: unknown[] = [NAS], enabled = true) {
  const record = host(pages, enabled);
  rendered = await renderWithApp(plugin, {
    manifest,
    locales: TEXT,
    permissions: ["web-endpoint.use"],
    hosts: [record] as never,
  });
  return record;
}

async function show(pages?: unknown[], endpointId: string | null = "nas") {
  const record = await app(pages);
  rendered!.renderTab("web-endpoint", {
    host: record,
    tab: {
      id: "tab-1",
      type: "web-endpoint",
      label: "NAS",
      data: endpointId ? { endpointId } : undefined,
    },
    isVisible: true,
  });
}

const frame = () => document.querySelector("iframe");
let listen: MockInstance<typeof window.addEventListener>;
/** The tab listens one effect after the frame appears, later on a busy machine. */
const framed = () =>
  waitFor(() => {
    expect(frame()).toBeTruthy();
    expect(listen).toHaveBeenCalledWith("message", expect.any(Function));
  });
/** What the page's own script tells the tab. */
function say(data: object, origin = "null") {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data,
        origin,
        source: frame()!.contentWindow,
      }),
    );
  });
}
const button = (name: string) => screen.findByRole("button", { name });
const failure = (extra: object) => Object.assign(new Error("Refused"), extra);

beforeEach(() => {
  listen = vi.spyOn(window, "addEventListener");
  api.launchPage.mockResolvedValue(PAGE);
  api.openPageWindow.mockResolvedValue(undefined);
  api.signInToPage.mockResolvedValue(undefined);
  vi.stubGlobal("open", open);
});
afterEach(async () => {
  cleanup();
  await rendered?.deactivate();
  rendered = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a page through Termix", () => {
  it("loads in a sandboxed frame", async () => {
    await show();
    await framed();
    expect(api.launchPage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "1" }),
      "nas",
      undefined,
      undefined,
    );
    expect(frame()!.getAttribute("src")).toBe(`${PAGE.url}/ui`);
    expect(frame()!.getAttribute("sandbox")).toBe(PAGE_SANDBOX);
    expect(frame()!.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("follows the page, goes back and reloads", async () => {
    await show();
    await framed();
    say({ termixPage: "ready", path: "/ui/" });
    const back = await button(TEXT.tab.back);
    expect(back).toHaveProperty("disabled", true);
    say({ termixPage: "path", path: "/ui/disks" });
    await screen.findByText("https://nas.elsewhere.test:5001/ui/disks");
    fireEvent.click(await button(TEXT.tab.reload));
    expect(frame()!.getAttribute("src")).toBe(`${PAGE.url}/ui/disks`);
    say({ termixPage: "ready", path: "/ui/disks" });
    fireEvent.click(back);
    expect(frame()!.getAttribute("src")).toBe(`${PAGE.url}/ui/`);
    say({ termixPage: "ready", path: "/ui/" });
    expect(back).toHaveProperty("disabled", true);
  });

  it("ignores a frame that is not sandboxed", async () => {
    await show();
    await framed();
    say({ termixPage: "path", path: "/evil" }, "http://termix.test");
    expect(screen.queryByText(/evil/)).toBeNull();
  });

  it("asks for the page's own login and says when it was refused", async () => {
    await show();
    await framed();
    const submit = async () => {
      fireEvent.change(await screen.findByLabelText(TEXT.signIn.username), {
        target: { value: "root" },
      });
      fireEvent.click(await button(TEXT.signIn.submit));
    };
    say({ termixPage: "problem", problem: "login" });
    expect(await screen.findByText("Sign in to NAS")).toBeTruthy();
    expect(screen.queryByText(TEXT.signIn.refused)).toBeNull();
    await submit();
    await waitFor(() =>
      expect(api.signInToPage).toHaveBeenCalledWith("local", "t", "root", ""),
    );
    await waitFor(() =>
      expect(screen.queryByText("Sign in to NAS")).toBeNull(),
    );
    say({ termixPage: "problem", problem: "login" });
    expect(await screen.findByText(TEXT.signIn.refused)).toBeTruthy();
    // Only the password is typed again.
    expect(screen.getByLabelText(TEXT.signIn.username)).toHaveProperty(
      "value",
      "root",
    );
  });

  it("opens again by itself after it ran out", async () => {
    await show();
    await framed();
    say({ termixPage: "ready", path: "/deep" });
    say({ termixPage: "problem", problem: "expired" });
    await waitFor(() => expect(api.launchPage).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(frame()?.getAttribute("src")).toBe(`${PAGE.url}/deep`),
    );
  });

  it("names the address a page went on to, and only opens it on a click", async () => {
    await show();
    await framed();
    say({
      termixPage: "problem",
      problem: "elsewhere",
      url: "https://other.test/x",
    });
    expect(await screen.findByText(TEXT.problem.elsewhere)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(await button("Open other.test"));
    expect(open).toHaveBeenCalledWith(
      "https://other.test/x",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("says once that parts of a page are missing", async () => {
    await show();
    await framed();
    say({ termixPage: "blocked" });
    expect(await screen.findByText(TEXT.notice.blocked)).toBeTruthy();
    fireEvent.click(await button("Close"));
    expect(screen.queryByText(TEXT.notice.blocked)).toBeNull();
  });

  it("retries a page that did not answer", async () => {
    await show();
    await framed();
    say({ termixPage: "problem", problem: "unreachable" });
    expect(await screen.findByText(TEXT.problem.unreachable)).toBeTruthy();
    fireEvent.click(await button("Retry"));
    await waitFor(() => expect(api.launchPage).toHaveBeenCalledTimes(2));
  });

  it("opens in a window of its own", async () => {
    await show();
    fireEvent.click(await button(TEXT.tab.openWindow));
    expect(api.openPageWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "1" }),
      "nas",
    );
    api.openPageWindow.mockRejectedValue(new Error("no"));
    fireEvent.click(await button(TEXT.tab.openWindow));
    expect(await screen.findByText(TEXT.notice.windowFailed)).toBeTruthy();
  });
});

describe("a page that does not open", () => {
  it("asks about a certificate and sends back the one that was shown", async () => {
    const certificate = {
      fingerprint: "AA:BB",
      subject: "nas.lan",
      issuer: "nas.lan",
      validTo: "2030-01-01T00:00:00Z",
      changed: false,
    };
    api.launchPage.mockRejectedValueOnce(
      failure({ code: "certificate", certificate }),
    );
    await show();
    expect(await screen.findByText(TEXT.certificate.untrusted)).toBeTruthy();
    expect(screen.getByText(/Issued to nas\.lan by nas\.lan/)).toBeTruthy();
    api.launchPage.mockRejectedValueOnce(
      failure({
        code: "certificate",
        certificate: { ...certificate, changed: true },
      }),
    );
    fireEvent.click(await button(TEXT.certificate.trust));
    expect(await screen.findByText(TEXT.certificate.changed)).toBeTruthy();
    expect(api.launchPage).toHaveBeenLastCalledWith(
      expect.anything(),
      "nas",
      "AA:BB",
      undefined,
    );
  });

  it("says that an admin has to allow a connect without SSH", async () => {
    api.launchPage.mockRejectedValue(failure({ code: "server-targets-off" }));
    await show();
    expect(await screen.findByText(TEXT.refused.serverTargetsOff)).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it("offers to ask for access", async () => {
    api.launchPage.mockRejectedValue(
      failure({ code: "access-required", requestTab: "requests" }),
    );
    await show();
    fireEvent.click(await button(TEXT.tab.requestAccess));
    expect(rendered!.shellCalls.at(-1)).toMatchObject({
      method: "openSingletonTab",
    });
  });

  it("shows the server's words and tries again", async () => {
    api.launchPage.mockRejectedValueOnce(failure({ message: "Timed out" }));
    await show();
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Timed out"),
    );
    fireEvent.click(await button("Retry"));
    await framed();
  });

  it("says to check the host's SSH key first, and can retry", async () => {
    api.launchPage.mockRejectedValue(failure({ code: "host-key-new" }));
    await show();
    expect(await screen.findByText(TEXT.refused.hostKeyNew)).toBeTruthy();
    expect(await button("Retry")).toBeTruthy();
  });

  it("says when the page or all of them are gone", async () => {
    await show([NAS], "other");
    expect(
      await screen.findByRole("heading", { name: TEXT.tab.notFound }),
    ).toBeTruthy();
    expect(api.launchPage).not.toHaveBeenCalled();
    cleanup();
    await rendered!.deactivate();
    await show([], null);
    expect(
      await screen.findByRole("heading", { name: TEXT.tab.noPages }),
    ).toBeTruthy();
  });
});

describe("a page this browser gets itself", () => {
  it("has less rights and no login cookie", async () => {
    api.launchPage.mockResolvedValue({
      mode: "direct",
      url: "https://nas.elsewhere.test:5001/",
    });
    await show();
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(frame()!.getAttribute("src")).toBe(
      "https://nas.elsewhere.test:5001/",
    );
    expect(frame()!.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    fireEvent.click(await button(TEXT.tab.openWindow));
    expect(open).toHaveBeenCalledWith(
      "https://nas.elsewhere.test:5001/",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("does not open at all where Termix's login would go along", async () => {
    api.launchPage.mockResolvedValue({
      mode: "direct",
      url: `https://${window.location.hostname}:5001/`,
    });
    await show();
    expect(await screen.findByText(TEXT.problem.sameSite)).toBeTruthy();
    expect(frame()).toBeNull();
    expect(
      screen.queryByRole("button", { name: TEXT.tab.openWindow }),
    ).toBeNull();
  });
});

describe("the desktop app's view", () => {
  it("opens the grant, passes the buttons on and closes with the tab", async () => {
    let asks: (id: string) => void = () => {};
    const view = {
      open: vi.fn(async () => ({ success: true })),
      setBounds: vi.fn(async () => {}),
      setVisible: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      navigate: vi.fn(async () => {}),
      signIn: vi.fn(async () => {}),
      onLogin: vi.fn((callback: typeof asks) => {
        asks = callback;
        return () => {};
      }),
    };
    (window as unknown as Record<string, unknown>).electronAPI = {
      embeddedView: view,
    };
    try {
      api.launchPage.mockResolvedValue({ mode: "view", grant: "g" });
      await show();
      await waitFor(() => expect(view.open).toHaveBeenCalled());
      const [{ id, ...options }] = view.open.mock.calls[0] as never as [
        { id: string },
      ];
      expect(options).toMatchObject({ grant: "g", pluginId: "web-endpoint" });
      expect(frame()).toBeNull();
      fireEvent.click(await button(TEXT.tab.back));
      fireEvent.click(await button(TEXT.tab.reload));
      expect(view.navigate.mock.calls).toEqual([
        [id, "back"],
        [id, "reload"],
      ]);
      act(() => asks("another"));
      expect(screen.queryByText("Sign in to NAS")).toBeNull();
      act(() => asks(id));
      fireEvent.change(await screen.findByLabelText(TEXT.signIn.username), {
        target: { value: "root" },
      });
      fireEvent.click(await button(TEXT.signIn.submit));
      expect(view.signIn).toHaveBeenCalledWith(id, "root", "");
      cleanup();
      expect(view.close).toHaveBeenCalledWith(id);
    } finally {
      delete (window as unknown as Record<string, unknown>).electronAPI;
    }
  });
});

describe("in the host tools and menu", () => {
  const actions = (record: unknown) =>
    rendered!.registered.hostActionsFor(record);

  it("has one entry, named after the only page", async () => {
    const [action, ...others] = actions(await app());
    expect(others).toEqual([]);
    expect(action.label?.(host([NAS]) as never)).toBe("NAS");
    const openTab = vi.fn();
    action.run?.(host([NAS]) as never, { openTab } as never);
    expect(openTab.mock.calls[0].slice(1)).toEqual([
      "web-endpoint",
      { label: "NAS", data: { endpointId: "nas" } },
    ]);
  });

  it("lists several, there and in a tab", async () => {
    const record = await app([NAS, ROUTER]);
    const [action] = actions(record);
    const items = (action.items as (host: never) => { label: string }[])(
      record as never,
    );
    expect(items.map(({ label }) => label)).toEqual(["NAS", "Router"]);
    expect(action.label?.(record as never)).toBeUndefined();
    rendered!.renderTab("web-endpoint", {
      host: record,
      tab: { id: "tab-1", type: "web-endpoint", label: "x" },
    });
    fireEvent.click(await screen.findByText("Router"));
    expect(rendered!.shellCalls.at(-1)).toMatchObject({ method: "openTab" });
    expect(api.launchPage).not.toHaveBeenCalled();
  });

  it("has none for a host without pages or with them off", async () => {
    await app();
    expect(actions({ ...host([]), id: "8" })).toEqual([]);
    expect(actions({ ...host([NAS], false), id: "9" })).toEqual([]);
    expect(actions({ id: "2" })).toEqual([]);
  });
});

describe("the host form", () => {
  async function section(settings: Record<string, unknown>) {
    await app();
    let form = {
      ip: "10.0.0.9",
      pluginSettings: { "web-endpoint": settings, docker: { on: true } },
    };
    const draw = () => {
      cleanup();
      rendered!.renderHostEditorSection("web-endpoint", {
        form,
        updateForm: ((patch: (now: typeof form) => Partial<typeof form>) => {
          form = { ...form, ...patch(form) };
        }) as never,
      });
    };
    draw();
    const saved = () => form.pluginSettings["web-endpoint"];
    return { draw, saved, all: () => form.pluginSettings };
  }

  it("adds a page, which turns them on, and removes the last one", async () => {
    const form = await section({});
    fireEvent.click(await button(TEXT.form.add));
    expect(form.saved()).toMatchObject({
      enableWebUi: true,
      webUiConfig: { endpoints: [{ label: "Web page", port: 443 }] },
    });
    expect(form.all().docker).toEqual({ on: true });
    form.draw();
    fireEvent.click(await button(TEXT.form.add));
    form.draw();
    expect(await screen.findByDisplayValue("Web page 2")).toBeTruthy();
    for (let n = 0; n < 2; n++) {
      fireEvent.click(
        (await screen.findAllByRole("button", { name: TEXT.form.remove }))[0],
      );
      form.draw();
    }
    expect(form.saved().webUiConfig).toBeNull();
  });

  it("edits a page and moves the usual port with the protocol", async () => {
    const form = await section({
      enableWebUi: true,
      webUiConfig: { endpoints: [ROUTER] },
    });
    const first = () =>
      (form.saved().webUiConfig as { endpoints: Record<string, unknown>[] })
        .endpoints[0];
    fireEvent.click(await screen.findByText("http"));
    expect(first()).toMatchObject({ scheme: "http", port: 80 });
    form.draw();
    fireEvent.change(await screen.findByDisplayValue("80"), {
      target: { value: "8006" },
    });
    form.draw();
    fireEvent.click(await screen.findByText("https"));
    expect(first()).toMatchObject({ scheme: "https", port: 8006 });
    form.draw();
    fireEvent.change(await screen.findByDisplayValue("Router"), {
      target: { value: "" },
    });
    form.draw();
    expect(await screen.findByText(TEXT.form.nameRequired)).toBeTruthy();
  });
});
