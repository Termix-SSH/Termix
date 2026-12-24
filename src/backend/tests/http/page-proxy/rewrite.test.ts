import { describe, expect, it } from "vitest";
import {
  importMap,
  rewriteCss,
  rewriteHtml,
  rewriteJs,
} from "../../../http/page-proxy/rewrite.js";

const P = "/plugin-api/web-endpoint/p/tick";
const html = (text: string) =>
  rewriteHtml(text, { prefix: P, head: "<!--H-->", base: `${P}/ui/` });

describe("addresses in a page", () => {
  it("sends the site's own through the ticket and leaves the rest", () => {
    const out = html(
      `<head></head><a href="/a?x=1">a</a><img src='/b.png' srcset="/b.png 1x, /c.png 2x"><form action=/go>` +
        `<a href="//cdn.test/x">c</a><a href="rel">d</a><a href="https://x.test/">e</a>`,
    );
    expect(out).toContain(`href="${P}/a?x=1"`);
    expect(out).toContain(`src='${P}/b.png'`);
    expect(out).toContain(`srcset="${P}/b.png 1x, ${P}/c.png 2x"`);
    expect(out).toContain(`action=${P}/go`);
    expect(out).toContain(
      `<a href="//cdn.test/x">c</a><a href="rel">d</a><a href="https://x.test/">e</a>`,
    );
  });

  it("changes styles, refreshes and handlers, and drops checksums", () => {
    const out = html(
      `<head><style>@import "/x.css";a{background:url(/i.png)}</style>` +
        `<meta http-equiv="refresh" content="0; url=/next"><script src="/a.js" integrity="sha384-x"></script>` +
        `</head><div style="background:url('/s.png')" onclick="location.href='/b'">`,
    );
    expect(out).toContain(`@import "${P}/x.css";a{background:url(${P}/i.png)}`);
    expect(out).toContain(`url=${P}/next`);
    expect(out).toContain(`<script src="${P}/a.js"></script>`);
    expect(out).toContain(`url('${P}/s.png')`);
    expect(out).toContain(`onclick="__termixAt.href='/b'"`);
  });

  it("puts its own things first in the head, whatever the page looks like", () => {
    expect(html("<!doctype html><html><head><script>1</script>")).toMatch(
      /^<!doctype html><html><head><!--H-->/,
    );
    expect(html("<!DOCTYPE html><p>x")).toMatch(/^<!DOCTYPE html><!--H-->/);
    expect(html("<html lang=en><body>")).toMatch(/^<html lang=en><!--H-->/);
    expect(html("plain")).toMatch(/^<!--H-->.*plain$/);
    // A head in a comment or a script is not the head.
    expect(html(`<!-- <head> --><script>"<head>"</script>`)).toMatch(
      /^<!--H-->/,
    );
  });

  it("names the page's address unless the page has a base", () => {
    expect(html("<head></head>")).toContain(
      `<base data-termix href="${P}/ui/">`,
    );
    const own = html(`<head><base href="/ui/"></head>`);
    expect(own).toContain(`<base href="${P}/ui/">`);
    expect(own).not.toContain("data-termix");
  });

  it("leaves data and broken markup as they are", () => {
    const data = `<script type="application/json">{"location.href = 1":"/a"}</script>`;
    expect(html(data)).toContain(data);
    expect(html("a < b <")).toContain("a < b <");
    expect(html("x<!-- never closed")).toContain("x<!-- never closed");
    expect(html('x<a href="')).toContain('x<a href="');
    expect(html("<!doctype")).toContain("<!doctype");
  });

  it("is quick on a page made to be slow", () => {
    const started = Date.now();
    html("<script>".repeat(20_000));
    html('<a "'.repeat(50_000));
    html("<!--".repeat(50_000));
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe("scripts", () => {
  it("sends the ways to leave a page through the page script", () => {
    expect(rewriteJs(`location.href="/a"`)).toBe(`__termixAt.href="/a"`);
    expect(rewriteJs("window.location = x")).toBe("__termixAt.href = x");
    expect(rewriteJs("document.location.replace(x)")).toBe(
      "__termixAt.replace(x)",
    );
    expect(rewriteJs("self.location.reload()")).toBe("__termixAt.reload()");
  });

  it("leaves reads and other names", () => {
    for (const code of [
      "if (location.href === x) y",
      "a = window.location.pathname",
      "my.location.href = 1",
      "allocation.assign(x)",
      "window.location == x",
      "const location = useLocation()",
    ]) {
      expect(rewriteJs(code)).toBe(code);
    }
  });
});

describe("the import map", () => {
  const own = { "/": `${P}/`, [`${P}/`]: `${P}/` };

  it("is added to a page that has none", () => {
    expect(JSON.parse(importMap(P))).toEqual({ imports: own });
    expect(html("<head></head>")).toContain(
      `<script type="importmap">${importMap(P)}</script>`,
    );
  });

  it("goes into the page's own, since not every browser takes two", () => {
    const map = {
      imports: { react: "/res/react.js", cdn: "https://c.test/x.js" },
      scopes: { "/old/": { react: "/res/old.js" } },
    };
    const out = html(
      `<head><script type="importmap">${JSON.stringify(map)}</script></head>`,
    );
    expect(out.match(/importmap/g)).toHaveLength(1);
    expect(JSON.parse(importMap(P, JSON.stringify(map)))).toEqual({
      imports: { ...own, react: `${P}/res/react.js`, cdn: map.imports.cdn },
      scopes: { [`${P}/old/`]: { react: `${P}/res/old.js` } },
    });
  });

  it("leaves a broken one, and can't end its script", () => {
    expect(importMap(P, "{ nope")).toBe("{ nope");
    expect(
      importMap(P, JSON.stringify({ imports: { "</script>": "/x" } })),
    ).not.toContain("<");
  });
});

it("changes only the addresses in a style sheet", () => {
  expect(rewriteCss(`a{b:url("/x")}c{d:url(//cdn/x)}e{f:url(x)}`, P)).toBe(
    `a{b:url("${P}/x")}c{d:url(//cdn/x)}e{f:url(x)}`,
  );
});
