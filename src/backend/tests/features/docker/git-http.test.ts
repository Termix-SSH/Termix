import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; auth: string }>,
  replies: [] as Response[],
  allowed: true,
}));

vi.mock("../../../network/safe-outbound-fetch.js", () => ({
  safeOutboundFetch: vi.fn(async (url: string, init: RequestInit) => {
    sent.calls.push({
      url,
      auth: (init.headers as Record<string, string>).Authorization ?? "",
    });
    return sent.replies.shift()!;
  }),
}));

vi.mock("../../../hosts/typed-address.js", () => ({
  isRefusedAddress: () => false,
  typedAddressAllowed: async () => sent.allowed,
}));

import { gitHttp } from "../../../features/docker/git/termix-git.js";
import { parseRepoUrl } from "../../../features/docker/git/urls.js";

const repo = parseRepoUrl("https://git.lan/a/b");
const get = (url = "https://git.lan/a/b/info/refs") =>
  gitHttp(repo).request({
    url,
    method: "GET",
    headers: { Authorization: "Basic x" },
  });
const redirect = (location: string) =>
  new Response(null, { status: 301, headers: { location } });

beforeEach(() => {
  sent.calls = [];
  sent.replies = [];
  sent.allowed = true;
});

describe("git over https through Termix", () => {
  it("follows a redirect on the same host", async () => {
    sent.replies = [redirect("/a/b.git/info/refs"), new Response("ok")];

    const result = await get();

    expect(result.statusCode).toBe(200);
    expect(sent.calls[1].url).toBe("https://git.lan/a/b.git/info/refs");
  });

  it.each([
    "https://evil.example/a/b",
    "http://git.lan/a/b",
    "https://git.lan:8443/a/b",
  ])("never sends the credential on to %s", async (location) => {
    sent.replies = [redirect(location)];
    await expect(get()).rejects.toThrow("redirected");
    expect(sent.calls).toHaveLength(1);
  });

  it("refuses an address on the Termix server itself", async () => {
    sent.allowed = false;
    await expect(get()).rejects.toThrow("not allowed");
    expect(sent.calls).toHaveLength(0);
  });
});
