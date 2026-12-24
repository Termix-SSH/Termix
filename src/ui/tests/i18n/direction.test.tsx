import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyDocumentLanguage,
  forceDirection,
  inlineSign,
  isolateLtr,
  isolateValue,
  languageDirection,
  mirrored,
  mirroredKey,
  useDirection,
  useEndSide,
} from "@/i18n/direction";
import i18n, { changeAppLanguage } from "@/i18n/i18n";
import { formatBytes, formatRate } from "@/lib/format";

const html = document.documentElement;

afterEach(async () => {
  forceDirection(null);
  await changeAppLanguage("en");
});

describe("direction", () => {
  it("reads right to left for Arabic and Hebrew only", () => {
    for (const code of ["ar", "he", "ar-SA", "fa", "ur"])
      expect(languageDirection(code)).toBe("rtl");
    for (const code of ["en", "de", "zh-CN", "hi"])
      expect(languageDirection(code)).toBe("ltr");
  });

  it("sets dir on the page with the language", async () => {
    await changeAppLanguage("ar");
    expect(html.lang).toBe("ar");
    expect(html.dir).toBe("rtl");
    await changeAppLanguage("he");
    expect(html.dir).toBe("rtl");
    await changeAppLanguage("en");
    expect(html.dir).toBe("ltr");
  });

  it("tells components when it changes", () => {
    const direction = renderHook(() => useDirection());
    const end = renderHook(() => useEndSide());
    expect(direction.result.current).toBe("ltr");
    expect(end.result.current).toBe("right");
    act(() => applyDocumentLanguage("ar"));
    expect(direction.result.current).toBe("rtl");
    expect(end.result.current).toBe("left");
  });

  it("holds a forced direction through a language change", () => {
    forceDirection("rtl");
    applyDocumentLanguage("en");
    expect(html.dir).toBe("rtl");
    forceDirection(null);
    expect(html.dir).toBe("ltr");
  });

  it("leaves sides, keys and values alone left to right", () => {
    expect(inlineSign()).toBe(1);
    expect(mirrored("left")).toBe("left");
    expect(mirroredKey("ArrowRight")).toBe("ArrowRight");
    expect(isolateValue("/var/log")).toBe("/var/log");
    expect(isolateLtr("2 GB")).toBe("2 GB");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });

  it("mirrors sides and arrows right to left", () => {
    forceDirection("rtl");
    expect(inlineSign()).toBe(-1);
    expect(mirrored("left")).toBe("right");
    expect(mirrored("right")).toBe("left");
    expect(mirrored("top")).toBe("top");
    expect(mirroredKey("ArrowRight")).toBe("ArrowLeft");
    expect(mirroredKey("ArrowLeft")).toBe("ArrowRight");
    expect(mirroredKey("Home")).toBe("Home");
  });

  it("keeps paths, flags and sizes in their own order", () => {
    forceDirection("rtl");
    for (const value of ["/var/log", "~/notes", ".env", "-rf", "a\\b"])
      expect(isolateValue(value)).toBe(`\u2068${value}\u2069`);
    expect(isolateValue("web-01")).toBe("web-01");
    expect(isolateValue("Production")).toBe("Production");
    expect(formatBytes(2048)).toBe("\u20662.0 KB\u2069");
    expect(formatRate(2048)).toBe("\u20662.0 KB/s\u2069");
  });

  it("isolates a path put into a translated sentence", async () => {
    i18n.addResource("en", "translation", "test.open", "Open {{path}}");
    expect(i18n.t("test.open", { path: "<a>&" })).toBe("Open <a>&");
    forceDirection("rtl");
    expect(i18n.t("test.open", { path: "/etc/hosts" })).toBe(
      "Open \u2068/etc/hosts\u2069",
    );
  });
});
