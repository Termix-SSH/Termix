import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  electron: false,
  origin: "remote",
  remoteId: 42 as number | null,
  root: "https://termix.test/sub/plugin-api/web-endpoint" as string | null,
  linked: "https://linked.test/" as string | null,
}));
vi.mock("@/lib/electron", async (original) => ({
  ...(await original<object>()),
  isElectron: () => env.electron,
}));
vi.mock("@/api/connection-origin", async (original) => ({
  ...(await original<object>()),
  resolveConnectionOrigin: async () => env.origin,
}));
vi.mock("@/api/plugin-transport", async (original) => ({
  ...(await original<object>()),
  pluginHttpUrl: async () => env.root,
}));
vi.mock("@/api/remote-server-api", async (original) => ({
  ...(await original<object>()),
  resolveRemoteHostId: async () => env.remoteId,
}));
vi.mock("@/plugin-host/desktop", async (original) => ({
  ...(await original<object>()),
  remoteServerUrl: async () => env.linked,
}));

import {
  launchPage,
  openPageWindow,
  pageCertificates,
  setWebPagesApp,
  signInToPage,
} from "@/features/web-endpoint/api";

const HOST = { id: "7", syncId: "s" } as never;
const post = vi.fn();
const get = vi.fn();
const tabs = { openTab: vi.fn() } as never;
const open = vi.fn();
const refused = (data: object) =>
  Object.assign(new Error("Request failed"), { response: { data } });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(env, {
    electron: false,
    origin: "remote",
    remoteId: 42,
    root: "https://termix.test/sub/plugin-api/web-endpoint",
    linked: "https://linked.test/",
  });
  setWebPagesApp({ apiFor: () => ({ post, get }) as never, tabs });
  vi.stubGlobal("open", open);
});
afterEach(() => {
  setWebPagesApp(null);
  vi.unstubAllGlobals();
});

describe("reading certificate dates", () => {
  it("asks the server that has the host, under its id there", async () => {
    env.electron = true;
    const known = { endpointId: "e1", validFrom: 1, validTo: 2 };
    get.mockResolvedValue({ data: { certificates: [known] } });

    expect(await pageCertificates(HOST)).toEqual([known]);
    expect(get).toHaveBeenCalledWith("/certificates/42");
  });
});

describe("launching a page", () => {
  it("names the saved page only, and puts the answer under Termix", async () => {
    post.mockResolvedValue({
      data: { mode: "page", ticket: "t", path: "/p/t", start: "/ui" },
    });
    expect(await launchPage(HOST, "e1", "AA")).toEqual({
      mode: "page",
      ticket: "t",
      url: "https://termix.test/sub/plugin-api/web-endpoint/p/t",
      start: "/ui",
      origin: "remote",
    });
    expect(post).toHaveBeenCalledWith("/launch", {
      hostId: 7,
      endpointId: "e1",
      base: "/sub/plugin-api/web-endpoint",
      trust: "AA",
    });
  });

  it("asks the linked server with its own id of the host", async () => {
    env.electron = true;
    post.mockResolvedValue({ data: { mode: "view", grant: "g" } });
    expect(await launchPage(HOST, "e1")).toEqual({ mode: "view", grant: "g" });
    expect(post.mock.calls[0][1]).toMatchObject({ hostId: 42 });
    env.remoteId = null;
    await expect(launchPage(HOST, "e1")).rejects.toMatchObject({
      code: "not-synced",
    });
  });

  it("keeps the server's words, code and certificate", async () => {
    const certificate = { fingerprint: "AA", changed: true };
    post.mockRejectedValue(
      refused({
        error: "Not trusted",
        code: "certificate",
        certificate,
        requestTab: "requests",
        requestKind: "verify",
      }),
    );
    await expect(launchPage(HOST, "e1")).rejects.toMatchObject({
      message: "Not trusted",
      code: "certificate",
      certificate,
      requestTab: "requests",
      requestKind: "verify",
    });
    post.mockRejectedValue("offline");
    await expect(launchPage(HOST, "e1")).rejects.toThrow("offline");
    env.root = null;
    await expect(launchPage(HOST, "e1")).rejects.toThrow("No server is linked");
    env.root = "https://termix.test/plugin-api/web-endpoint";
    setWebPagesApp(null);
    await expect(launchPage(HOST, "e1")).rejects.toThrow("not active");
  });
});

describe("signing in", () => {
  it("sends the login to Termix, never to the page", async () => {
    post.mockResolvedValue({ data: {} });
    await signInToPage("remote", "t", "root", "pw");
    expect(post).toHaveBeenCalledWith("/sign-in", {
      ticket: "t",
      username: "root",
      password: "pw",
    });
    post.mockRejectedValue(refused({ error: "Gone" }));
    await expect(signInToPage("remote", "t", "a", "b")).rejects.toThrow("Gone");
  });
});

describe("a window of its own", () => {
  it("is a Termix page in a browser, without a way back to this one", async () => {
    await openPageWindow(HOST, "e 1");
    expect(open).toHaveBeenCalledWith(
      `${window.location.pathname}?view=web-endpoint&hostId=7&page=e%201`,
      "_blank",
      "noopener",
    );
    expect(post).not.toHaveBeenCalled();
  });

  it("is the desktop app's own, or the linked server's", async () => {
    env.electron = true;
    env.origin = "local";
    post.mockResolvedValue({ data: {} });
    await openPageWindow(HOST, "e1");
    expect(post).toHaveBeenCalledWith("/open-window", {
      hostId: 7,
      endpointId: "e1",
    });
    expect(open).not.toHaveBeenCalled();
    env.origin = "remote";
    await openPageWindow(HOST, "e1");
    expect(open).toHaveBeenCalledWith(
      "https://linked.test/?view=web-endpoint&hostId=42&page=e1",
      "_blank",
      "noopener",
    );
    env.linked = null;
    await openPageWindow(HOST, "e1");
    expect(open).toHaveBeenCalledOnce();
    env.remoteId = null;
    await expect(openPageWindow(HOST, "e1")).rejects.toMatchObject({
      code: "not-synced",
    });
  });
});
