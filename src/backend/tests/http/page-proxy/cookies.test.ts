import { describe, expect, it } from "vitest";
import { CookieJar } from "../../../http/page-proxy/cookies.js";

let now = 1_000_000;
const jar = () => new CookieJar(() => now);

describe("cookies of a proxied site", () => {
  it("sends what the server set back on the paths it is for", () => {
    const cookies = jar();
    expect(
      cookies.store(["sid=abc; Path=/; HttpOnly", "tab=2; Path=/admin"], "/"),
    ).toBe(true);
    expect(cookies.header("/")).toBe("sid=abc");
    expect(cookies.header("/admin/users")).toBe("tab=2; sid=abc");
    expect(cookies.header("/administrator")).toBe("sid=abc");
    expect(cookies.store(undefined, "/")).toBe(false);
  });

  it("uses the folder of the page without a path", () => {
    const cookies = jar();
    cookies.store(["a=1"], "/ui/login");
    expect(cookies.header("/ui/home")).toBe("a=1");
    expect(cookies.header("/")).toBe("");
  });

  it("hides an HttpOnly cookie from the page and keeps it from changing it", () => {
    const cookies = jar();
    cookies.store(["sid=abc; Path=/; HttpOnly", "csrf=x; Path=/"], "/");
    expect(cookies.visible("/")).toBe("csrf=x");
    cookies.setFromPage("sid=stolen; path=/", "/");
    cookies.setFromPage("own=1; path=/; HttpOnly", "/");
    cookies.setFromPage("csrf=y; path=/", "/");
    expect(cookies.header("/")).toBe("sid=abc; csrf=y");
  });

  it("forgets a cookie when it expires or is removed", () => {
    const cookies = jar();
    cookies.store(
      ["a=1; Path=/; Max-Age=10", "b=1; Path=/", "c=1; Path=/; Expires=bad"],
      "/",
    );
    cookies.store(["b=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT"], "/");
    expect(cookies.header("/")).toBe("a=1; c=1");
    now += 11_000;
    expect(cookies.header("/")).toBe("c=1");
    cookies.setFromPage("c=; path=/; max-age=0", "/");
    expect(cookies.header("/")).toBe("");
  });

  it("refuses a cookie that could break a header, and keeps a limit", () => {
    const cookies = jar();
    cookies.setFromPage("a=1\r\nx-evil: 1", "/");
    cookies.setFromPage("=nameless", "/");
    cookies.setFromPage(`big=${"x".repeat(9000)}`, "/");
    expect(cookies.header("/")).toBe("");
    for (let i = 0; i < 250; i++) cookies.setFromPage(`c${i}=1; path=/`, "/");
    const names = cookies.header("/").split("; ");
    expect(names).toHaveLength(200);
    expect(names).toContain("c249=1");
  });
});
