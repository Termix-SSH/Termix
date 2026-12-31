import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ isElectron: vi.fn(() => false) }));
vi.mock("@/lib/electron", () => electron);

import { serverHasNewerBuild } from "@/auth/version-check";

function page(entry: string) {
  return `<html><script type="module" crossorigin src="${entry}"></script></html>`;
}

let script: HTMLScriptElement;

beforeEach(() => {
  script = document.createElement("script");
  script.type = "module";
  script.src = `${location.origin}/termix/assets/index-aaa.js`;
  document.head.appendChild(script);
});

afterEach(() => {
  script.remove();
  vi.unstubAllGlobals();
  electron.isElectron.mockReturnValue(false);
});

describe("serverHasNewerBuild", () => {
  it("sees a new entry script under the same base path", async () => {
    const fetch = vi.fn(
      async () => new Response(page("/termix/assets/index-bbb.js")),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await serverHasNewerBuild()).toBe(true);
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe(
      `${location.origin}/termix/`,
    );
  });

  it("is false for the same build, a failed fetch or the desktop app", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(page("/termix/assets/index-aaa.js"))),
    );
    expect(await serverHasNewerBuild()).toBe(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 502 })),
    );
    expect(await serverHasNewerBuild()).toBe(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    expect(await serverHasNewerBuild()).toBe(false);
    electron.isElectron.mockReturnValue(true);
    expect(await serverHasNewerBuild()).toBe(false);
  });
});
