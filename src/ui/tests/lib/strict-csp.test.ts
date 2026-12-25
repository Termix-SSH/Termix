import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  installStrictCsp,
  installTrustedTypes,
  ownScriptUrl,
} from "@/lib/strict-csp";

/** The part of a constructed sheet the stand in uses; jsdom has no adopting. */
class FakeSheet {
  text = "";
  replaceSync(text: string) {
    this.text = text;
  }
}

function adopted(root: unknown = document): string[] {
  return (root as { adoptedStyleSheets: FakeSheet[] }).adoptedStyleSheets.map(
    (sheet) => sheet.text,
  );
}

function style(text: string): HTMLStyleElement {
  const element = document.createElement("style");
  element.textContent = text;
  return element;
}

beforeAll(() => {
  vi.stubGlobal("CSSStyleSheet", FakeSheet);
  Object.defineProperty(document, "adoptedStyleSheets", {
    value: [],
    writable: true,
  });
  installStrictCsp();
});

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("style tags under a strict policy", () => {
  it("never puts a real style element in the page", () => {
    document.head.append(style("a{}"));
    expect(document.querySelector("style")).toBeNull();
    expect(adopted()).toEqual(["a{}"]);
  });

  it("keeps the order the tags have in the page", () => {
    document.head.append(style("late{}"));
    document.head.prepend(style("early{}"));
    expect(adopted()).toEqual(["early{}", "late{}"]);
  });

  it("follows new text at once and drops the sheet with the tag", () => {
    const element = style("a{}");
    expect(element.sheet).toBeNull();
    document.head.append(element);
    element.textContent = "b{}";
    expect(adopted()).toEqual(["b{}"]);
    element.innerHTML = "c>d{}";
    expect(adopted()).toEqual(["c>d{}"]);
    expect(element.textContent).toBe("c>d{}");
    element.remove();
    expect(adopted()).toEqual([]);
    expect(element.sheet).toBeNull();
  });

  it("sees a text node added after the tag is in the page", async () => {
    const element = document.createElement("style");
    document.head.append(element);
    element.append("a{}");
    await Promise.resolve();
    expect(adopted()).toEqual(["a{}"]);
  });

  it("leaves sheets a library adopted itself alone", () => {
    const own = new FakeSheet();
    own.text = "library{}";
    document.adoptedStyleSheets = [own as unknown as CSSStyleSheet];
    const element = style("a{}");
    document.head.append(element);
    expect(adopted()).toEqual(["library{}", "a{}"]);
    element.remove();
    expect(adopted()).toEqual(["library{}"]);
    document.adoptedStyleSheets = [];
  });

  it("sets style text through the element, not the attribute", () => {
    const cssText = vi.spyOn(CSSStyleDeclaration.prototype, "cssText", "set");
    const box = document.createElement("div");
    box.setAttribute("style", "color: red;");
    box.setAttribute("title", "x");
    expect(cssText).toHaveBeenCalledExactlyOnceWith("color: red;");
    expect(box.style.color).toBe("red");
    expect(box.title).toBe("x");
    cssText.mockRestore();
  });
});

describe("the Trusted Types policy", () => {
  it("lets through scripts of this site only", () => {
    expect(ownScriptUrl("/sw.js")).toBe("/sw.js");
    expect(ownScriptUrl("./assets/pdf.worker.mjs")).toBe(
      "./assets/pdf.worker.mjs",
    );
    expect(ownScriptUrl("https://elsewhere.test/x.js")).toBeNull();
    expect(ownScriptUrl("data:text/javascript,1")).toBeNull();
  });

  it("makes one default policy that lets no HTML through", () => {
    const createPolicy = vi.fn();
    vi.stubGlobal("trustedTypes", { createPolicy });
    installTrustedTypes();
    expect(createPolicy).toHaveBeenCalledExactlyOnceWith("default", {
      createScriptURL: ownScriptUrl,
      createHTML: expect.any(Function),
    });
    const { createHTML } = createPolicy.mock.calls[0][1];
    expect(createHTML("")).toBe("");
    expect(createHTML("<b>x</b>")).toBeNull();
    createPolicy.mockImplementation(() => {
      throw new TypeError("refused by a proxy's policy");
    });
    expect(installTrustedTypes).not.toThrow();
    vi.stubGlobal("trustedTypes", undefined);
  });
});
