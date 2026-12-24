import { describe, expect, it, vi } from "vitest";
import { searchDocs } from "@/lib/docs-search";
import { anchor, readPage } from "../../../../scripts/docs-index.mjs";

const pages: [string, string, [string, string][]][] = [
  ["Hosts", "guide/hosts", [["Jump hosts", "jump-hosts"]]],
  ["Docker", "guide/docker", [["Stacks", "stacks"]]],
  ["Alerts", "guide/alerts", [["Docker events", "docker-events"]]],
];

describe("docs search", () => {
  it("lists title matches first, then headings with their anchor", () => {
    expect(searchDocs("docker", 5, pages)).toEqual([
      { title: "Docker", path: "guide/docker" },
      {
        title: "Alerts",
        path: "guide/alerts#docker-events",
        heading: "Docker events",
      },
    ]);
    expect(searchDocs("hosts jump", 5, pages)[0].path).toBe(
      "guide/hosts#jump-hosts",
    );
    expect(searchDocs("o", 5, pages)).toEqual([]);
  });

  it("finds real pages without a request", () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    expect(searchDocs("reverse proxy", 6).length).toBeGreaterThan(0);
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});

describe("docs index", () => {
  it("makes anchors and addresses the way the docs site does", () => {
    expect(anchor("TLS to the database (MySQL)")).toBe(
      "tls-to-the-database-mysql",
    );
    const page = readPage(
      [
        "---",
        "title: Getting started",
        "slug: /intro",
        "---",
        "```bash",
        "## not a heading",
        "```",
        "## Where to [go](x)",
        "## Where to go",
        "### Own id {#mine}",
      ].join("\n"),
      "start/index.md",
      "",
    );
    expect(page).toEqual([
      "Getting started",
      "intro",
      [
        ["Where to go", "where-to-go"],
        ["Where to go", "where-to-go-1"],
        ["Own id", "mine"],
      ],
    ]);
    expect(readPage("# UI", "ui/index.md", "develop")?.[1]).toBe("develop/ui");
    expect(readPage("text only", "x.md", "")).toBeNull();
  });
});
