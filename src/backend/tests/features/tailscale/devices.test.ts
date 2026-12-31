import { describe, expect, it } from "vitest";
import {
  headscaleDevices,
  headscaleUrl,
  tailscaleDevices,
} from "../../../features/tailscale/devices.js";
import { SourceError } from "../../../hosts/sources/types.js";
import {
  fakeFetch,
  json,
  status,
  type Handler,
} from "../cloud-providers/fake-cloud.js";

const KEY = "tskey-api-hidden";
const read = (handler: Handler, key = KEY) => {
  const fetch = fakeFetch(handler);
  return { fetch, result: tailscaleDevices({ fetch, key }) };
};
const headscale = (handler: Handler, address = "https://hs.example/base/") => {
  const fetch = fakeFetch(handler);
  return {
    fetch,
    result: headscaleDevices({
      fetch,
      key: "hidden",
      url: headscaleUrl(address),
      allowPrivateHosts: ["hs.example"],
    }),
  };
};
const keyOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(SourceError);
  expect(JSON.stringify(error) + String(error)).not.toContain("hidden");
  return (error as SourceError).key.replace("features.tailscale.errors.", "");
};

describe("Tailscale", () => {
  it("reads devices by their stable id, with the key in the header only", async () => {
    const { fetch, result } = read(() =>
      json({
        devices: [
          {
            id: "123",
            nodeId: "nABC",
            name: "web-1.tail1.ts.net",
            hostname: "web",
            addresses: ["100.64.0.1", "fd7a::1"],
            os: "linux",
            tags: ["tag:prod"],
            connectedToControl: true,
            sshEnabled: true,
            authorized: true,
          },
          {
            id: "124",
            hostname: "old",
            lastSeen: "2020-01-01T00:00:00Z",
            authorized: false,
          },
        ],
      }),
    );
    expect(await result).toEqual([
      {
        id: "nABC",
        name: "web-1",
        dnsName: "web-1.tail1.ts.net",
        addresses: ["100.64.0.1", "fd7a::1"],
        os: "linux",
        tags: ["tag:prod"],
        online: true,
        tailscaleSsh: true,
        approved: true,
      },
      {
        id: "124",
        name: "old",
        dnsName: null,
        addresses: [],
        os: "",
        tags: [],
        online: false,
        tailscaleSsh: false,
        approved: false,
      },
    ]);
    expect(fetch.calls).toEqual([
      {
        url: "https://api.tailscale.com/api/v2/tailnet/-/devices?fields=all",
        init: expect.objectContaining({
          headers: { Authorization: `Bearer ${KEY}` },
          redirect: "error",
        }),
      },
    ]);
    expect(fetch.calls[0].init.allowPrivateHosts).toBeUndefined();
  });

  it("counts a device seen in the last minutes as online", async () => {
    const { result } = read(() =>
      json({ devices: [{ id: "1", lastSeen: new Date().toISOString() }] }),
    );
    expect((await result)[0].online).toBe(true);
  });

  // The API answers everything at once, so nothing may be cut off.
  it("reads a tailnet of thousands in one go", async () => {
    const { fetch, result } = read(() =>
      json({
        devices: Array.from({ length: 5000 }, (_, i) => ({ nodeId: `n${i}` })),
      }),
    );
    expect(await result).toHaveLength(5000);
    expect(fetch.calls).toHaveLength(1);
  });

  it("signs in with an OAuth client secret", async () => {
    const secret = "tskey-client-kID1CNTRL-hiddenpart";
    const { fetch, result } = read(
      (url) =>
        url.pathname.endsWith("/oauth/token")
          ? json({ access_token: "short" })
          : json({ devices: [] }),
      secret,
    );
    expect(await result).toEqual([]);
    expect(fetch.calls.map(({ url }) => url)).toEqual([
      "https://api.tailscale.com/api/v2/oauth/token",
      "https://api.tailscale.com/api/v2/tailnet/-/devices?fields=all",
    ]);
    expect(
      Object.fromEntries(new URLSearchParams(String(fetch.calls[0].init.body))),
    ).toEqual({
      grant_type: "client_credentials",
      client_id: "kID1CNTRL",
      client_secret: secret,
    });
    expect(fetch.calls[1].init.headers).toEqual({
      Authorization: "Bearer short",
    });
  });

  it.each([
    [400, "keyRefused"],
    [401, "keyRefused"],
    [500, "status"],
  ])("tells a refused OAuth client from a %i", async (code, key) => {
    const { result } = read(() => status(code), "tskey-client-kID-hidden");
    expect(await keyOf(result)).toBe(key);
  });

  it("does not take an OAuth answer without a token", async () => {
    const { result } = read(() => json({}), "tskey-client-kID-hidden");
    expect(await keyOf(result)).toBe("badAnswer");
  });

  it.each([
    [401, "keyRefused"],
    [403, "noRights"],
    [429, "rateLimited"],
    [404, "status"],
    [502, "status"],
  ])("answers a %i with %s", async (code, key) => {
    const { result } = read(() => status(code, "API key hidden is expired"));
    expect(await keyOf(result)).toBe(key);
  });

  it("refuses a key that is no header value without sending it", async () => {
    const { fetch, result } = read(() => json({}), "hidden\nkey");
    expect(await keyOf(result)).toBe("keyRefused");
    expect(fetch.calls).toEqual([]);
  });

  it.each([
    "not json",
    "[]",
    "null",
    '{"message":"hidden"}',
    '{"devices":"none"}',
    '{"devices":[{"name":"no id"}]}',
    '{"devices":[null]}',
  ])("never takes %s for an empty tailnet", async (body) => {
    const { result } = read(() => new Response(body, { status: 200 }));
    expect(await keyOf(result)).toBe("badAnswer");
  });

  it("says when the server is out of reach, and stops when told to", async () => {
    const down = read(() => {
      throw new TypeError("fetch failed for hidden");
    });
    expect(await keyOf(down.result)).toBe("unreachable");
    const stop = AbortSignal.abort(new Error("stopped"));
    await expect(
      tailscaleDevices({ fetch: fakeFetch(), key: KEY, signal: stop }),
    ).rejects.toThrow("stopped");
  });
});

describe("Headscale", () => {
  const node = {
    id: "18446744073709551614",
    name: "original",
    givenName: "gateway",
    ipAddresses: ["100.64.0.10", "fd7a::a"],
    online: true,
    machineKey: "hidden",
    preAuthKey: { key: "hidden" },
    tags: ["tag:router"],
  };

  it("reads nodes from its own address, without their key material", async () => {
    const { fetch, result } = headscale(() =>
      json({
        nodes: [
          node,
          { id: "2", name: "old", forcedTags: ["tag:a"], validTags: ["tag:b"] },
        ],
      }),
    );
    const devices = await result;
    expect(devices).toEqual([
      {
        id: "18446744073709551614",
        name: "gateway",
        dnsName: null,
        addresses: ["100.64.0.10", "fd7a::a"],
        os: "",
        tags: ["tag:router"],
        online: true,
        tailscaleSsh: false,
        approved: true,
      },
      expect.objectContaining({
        id: "2",
        name: "old",
        online: false,
        tags: ["tag:a", "tag:b"],
      }),
    ]);
    expect(fetch.calls[0]).toEqual({
      url: "https://hs.example/base/api/v1/node",
      init: expect.objectContaining({
        headers: { Authorization: "Bearer hidden" },
        allowPrivateHosts: ["hs.example"],
        redirect: "error",
      }),
    });
  });

  it.each([{}, { nodes: null }, { nodes: [] }])(
    "takes %o as no nodes",
    async (body) => {
      expect(await headscale(() => json(body)).result).toEqual([]);
    },
  );

  it("does not take a Tailscale answer for an empty list", async () => {
    const { result } = headscale(() => json({ devices: [] }));
    expect(await keyOf(result)).toBe("badAnswer");
  });

  it("says when the guard refused a private address", async () => {
    const { result } = headscale(() => {
      throw new TypeError("fetch failed", {
        cause: new Error("Private destinations are not allowed"),
      });
    });
    expect(await keyOf(result)).toBe("private");
  });

  it.each([
    "",
    "hs.example",
    "file:///etc/passwd",
    "https://user:hidden@hs.example",
    "https://hs.example?key=hidden",
    "https://hs.example/#x",
  ])("refuses %s as an address", (address) => {
    expect(() => headscaleUrl(address)).toThrow(
      "features.tailscale.errors.badAddress",
    );
  });
});
