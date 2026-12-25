import { describe, expect, it, vi } from "vitest";
import type { WebEndpoint } from "../../../../backend/features/web-endpoint/config";
import {
  formPages,
  hasPageErrors,
  newPage,
  openPages,
  pageErrors,
  pagesOf,
  routeOf,
  withRoute,
  type PageRoute,
} from "@/features/web-endpoint/pages";

const page = (overrides: Partial<WebEndpoint> = {}): WebEndpoint => ({
  id: "a",
  label: "NAS",
  scheme: "https",
  port: 443,
  path: "/",
  access: "termix",
  render: "embedded",
  ...overrides,
});
const host = (pages: unknown[], enableWebUi: unknown = true) =>
  ({
    id: "1",
    ip: "10.0.0.1",
    pluginSettings: {
      "web-endpoint": { enableWebUi, webUiConfig: { endpoints: pages } },
    },
  }) as never;

describe("a host's pages", () => {
  it("has none while they are off", () => {
    expect(pagesOf(host([page()])).map(({ id }) => id)).toEqual(["a"]);
    expect(pagesOf(host([page()], false))).toEqual([]);
    expect(pagesOf(host([page()], "true"))).toEqual([]);
    expect(pagesOf({} as never)).toEqual([]);
  });

  it("opens the only one, else a list", () => {
    const openTab = vi.fn();
    openPages(host([page()]), { openTab });
    expect(openTab.mock.calls[0].slice(1)).toEqual([
      "web-endpoint",
      { label: "NAS", data: { endpointId: "a" } },
    ]);
    openPages(host([page(), page({ id: "b", label: "B" })]), { openTab });
    expect(openTab.mock.calls[1].slice(1)).toEqual(["web-endpoint"]);
  });
});

describe("how a page is reached", () => {
  it("reads what 26.12 saved", () => {
    expect(routeOf(page({ access: "direct" }))).toBe("browser");
    expect(routeOf(page({ access: "tunnel" }))).toBe("ssh");
    expect(routeOf(page({ termixRoute: "tunnel" }))).toBe("ssh");
    expect(routeOf(page({ termixRoute: "direct" }))).toBe("server");
    expect(routeOf(page())).toBe("auto");
  });

  it("writes what it reads", () => {
    for (const route of ["auto", "ssh", "server", "browser"] as PageRoute[]) {
      const next = withRoute(page({ termixRoute: "tunnel" }), route);
      expect(routeOf(next)).toBe(route);
    }
    expect(withRoute(page({ termixRoute: "direct" }), "auto")).toEqual(page());
  });
});

describe("the form's checks", () => {
  it("says what is wrong with each page", () => {
    expect(
      pageErrors([
        page(),
        page({ label: " nas " }),
        page({ label: " ", port: 0 }),
        page({ label: "C", port: 65536, path: "//evil.test" }),
        page({ label: "D", port: 1.5 }),
      ]),
    ).toEqual([
      {},
      { label: "form.nameTaken" },
      { label: "form.nameRequired", port: "form.portRange" },
      { port: "form.portRange", path: "form.pathInvalid" },
      { port: "form.portRange" },
    ]);
  });

  it("only counts while the pages are on", () => {
    const webUiConfig = { endpoints: [page({ port: 0 })] };
    expect(hasPageErrors({ enableWebUi: true, webUiConfig })).toBe(true);
    expect(hasPageErrors({ enableWebUi: false, webUiConfig })).toBe(false);
    expect(hasPageErrors({ enableWebUi: true, webUiConfig: null })).toBe(false);
    expect(hasPageErrors(undefined)).toBe(false);
  });

  it("keeps a broken page while it is edited, and reads stored text", () => {
    const broken = page({ port: 0 });
    expect(formPages({ webUiConfig: { endpoints: [broken] } })).toEqual([
      broken,
    ]);
    const stored = JSON.stringify({ endpoints: [page()] });
    expect(formPages({ webUiConfig: stored })).toMatchObject([{ id: "a" }]);
    expect(formPages(undefined)).toEqual([]);
  });

  it("starts a new page that can be saved as it is", () => {
    expect(pageErrors([newPage("Web page")])).toEqual([{}]);
    expect(newPage("x".repeat(500)).label.length).toBeLessThan(500);
  });
});
