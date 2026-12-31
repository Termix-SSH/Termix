import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeElectron } from "./fake-electron";

const { createLoginCookies, cookieRemovalUrl, removeStoredLoginCookies } =
  createRequire(import.meta.url)("../../../../electron/login-cookies.cjs");

const SERVER = "https://termix.example";

function jar() {
  const { userData, safeStorage } = fakeElectron();
  const file = path.join(userData, "electron-auth-cookies.json");
  const log = vi.fn();
  const open = () => {
    const cookies = createLoginCookies({ file, safeStorage, log });
    cookies.load();
    return cookies;
  };
  return { file, safeStorage, log, open, cookies: open() };
}

afterEach(() => vi.useRealTimers());

describe("login cookies", () => {
  it("keeps a login sealed on disk and has it after a restart", () => {
    const { cookies, file, open } = jar();
    cookies.remember(SERVER + "/users/login", "jwt=secret-login; Path=/");
    expect(fs.readFileSync(file, "utf8")).not.toContain("secret-login");
    expect(open().find(SERVER + "/hosts")).toMatchObject({
      name: "jwt",
      value: "secret-login",
    });
  });

  it("writes nothing without protected storage, and drops an old file", () => {
    const { file, safeStorage, open } = jar();
    fs.writeFileSync(file, "{}");
    safeStorage.isEncryptionAvailable.mockReturnValue(false);
    const cookies = open();
    expect(fs.existsSync(file)).toBe(false);
    cookies.remember(SERVER, "jwt=a");
    expect(fs.existsSync(file)).toBe(false);
    expect(cookies.find(SERVER)?.value).toBe("a");
  });

  it("gives a login only to the server that set it", () => {
    const { cookies } = jar();
    cookies.remember(SERVER, "jwt=a");
    expect(cookies.find("wss://termix.example/plugin-ws/x")?.value).toBe("a");
    for (const url of [
      "https://other.example/",
      "https://termix.example:8443/",
      "http://termix.example/",
      "not a url",
    ]) {
      expect(cookies.find(url)).toBeNull();
    }
  });

  it("takes the login a server set over http along to https", () => {
    const { cookies } = jar();
    cookies.remember("http://termix.example/", "jwt=a");
    expect(cookies.find(SERVER)?.value).toBe("a");
  });

  it("reads the __Host- name and leaves other cookies alone", () => {
    const { cookies } = jar();
    cookies.remember(SERVER, "theme=dark");
    cookies.remember(SERVER, "=broken");
    cookies.remember("nope", "jwt=a");
    expect(cookies.find(SERVER)).toBeNull();
    cookies.remember(SERVER, "__Host-jwt=b; Secure; Path=/");
    expect(cookies.find(SERVER)?.value).toBe("b");
  });

  it("forgets a login that ran out or was cleared by the server", () => {
    vi.useFakeTimers({ now: Date.parse("2026-01-01T00:00:00Z") });
    const { cookies } = jar();
    cookies.remember(SERVER, "jwt=a; Max-Age=60");
    vi.advanceTimersByTime(59_000);
    expect(cookies.find(SERVER)?.value).toBe("a");
    vi.advanceTimersByTime(2_000);
    expect(cookies.find(SERVER)).toBeNull();

    cookies.remember(SERVER, "jwt=b; Expires=Fri, 02 Jan 2026 00:00:00 GMT");
    expect(cookies.find(SERVER)?.value).toBe("b");
    cookies.remember(SERVER, "jwt=; Max-Age=0");
    expect(cookies.find(SERVER)).toBeNull();
  });

  it("forgets everything on sign out", () => {
    const { cookies, file, open } = jar();
    cookies.remember(SERVER, "jwt=a");
    cookies.clear();
    expect(cookies.find(SERVER)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
    expect(open().find(SERVER)).toBeNull();
  });

  it("starts empty when the file is broken or from another machine", () => {
    const { file, safeStorage, open, log } = jar();
    fs.writeFileSync(file, "not json");
    expect(open().find(SERVER)).toBeNull();
    const cookies = open();
    cookies.remember(SERVER, "jwt=a");
    safeStorage.decryptString.mockImplementation(() => {
      throw new Error("wrong key");
    });
    expect(open().find(SERVER)).toBeNull();
    expect(log).toHaveBeenCalled();
  });
});

describe("cookies Chromium stored", () => {
  it("removes every login cookie, once per session", async () => {
    const cookie = {
      name: "jwt",
      domain: ".a.example",
      path: "/x",
      secure: true,
    };
    const get = vi.fn(async ({ name }: { name: string }) =>
      name === "jwt" ? [cookie] : [],
    );
    const session = { cookies: { get, remove: vi.fn(async () => {}) } };
    await removeStoredLoginCookies([session, session], vi.fn());
    expect(session.cookies.remove).toHaveBeenCalledExactlyOnceWith(
      "https://a.example/x",
      "jwt",
    );
    const log = vi.fn();
    get.mockRejectedValue(new Error("no store"));
    await expect(
      removeStoredLoginCookies([session], log),
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });

  it("builds the address of a cookie without a domain", () => {
    expect(cookieRemovalUrl({})).toBe("http://localhost/");
  });
});
