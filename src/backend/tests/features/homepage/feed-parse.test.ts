import { describe, expect, it } from "vitest";
import { parseFeed } from "../../../features/homepage/feed-parse.js";

function ms(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

describe("feed parsing", () => {
  it("reads RSS items with CDATA and both link styles", () => {
    const xml = `<rss><channel>
      <item><title><![CDATA[ First ]]></title><link>https://a.test/1</link>
        <pubDate>Fri, 20 Nov 2026 10:00:00 GMT</pubDate><description>Hi</description></item>
      <item><title>Second</title><link rel="alternate" href="https://a.test/2" /></item>
      <item><link>https://a.test/3</link></item>
    </channel></rss>`;
    expect(parseFeed(xml)).toEqual([
      {
        title: "First",
        link: "https://a.test/1",
        pubDate: "Fri, 20 Nov 2026 10:00:00 GMT",
        description: "Hi",
      },
      {
        title: "Second",
        link: "https://a.test/2",
        pubDate: null,
        description: null,
      },
      {
        title: "(no title)",
        link: "https://a.test/3",
        pubDate: null,
        description: null,
      },
    ]);
  });

  it("falls back to Atom entries", () => {
    const xml = `<feed><entry><title>A</title><link rel="self" href="https://a.test/e"/>
      <published>2026-11-20</published><summary>S</summary></entry></feed>`;
    expect(parseFeed(xml)).toEqual([
      {
        title: "A",
        link: "https://a.test/e",
        pubDate: "2026-11-20",
        description: "S",
      },
    ]);
  });

  it("stops at 50 items", () => {
    const xml = "<item><title>x</title></item>".repeat(80);
    expect(parseFeed(xml)).toHaveLength(50);
  });

  it("stays fast on a hostile 5 MB feed", () => {
    expect(ms(() => parseFeed("<item>".repeat(800_000)))).toBeLessThan(1000);
    expect(ms(() => parseFeed("<entry>".repeat(700_000)))).toBeLessThan(1000);
    expect(
      ms(() => parseFeed(`<item>${"<title".repeat(800_000)}</item>`)),
    ).toBeLessThan(1000);
    expect(
      ms(() => parseFeed(`<item>${'<link href="'.repeat(400_000)}</item>`)),
    ).toBeLessThan(1000);
  });
});
