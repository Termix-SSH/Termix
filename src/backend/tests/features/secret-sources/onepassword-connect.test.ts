import { describe, expect, it, vi } from "vitest";
import {
  parseSecretReference,
  resolveConnectReference,
  testConnectSource,
} from "../../../features/secret-sources/onepassword-connect.js";
import type { PluginFetch } from "../../../plugins/sdk/backend.js";

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

describe("1Password secret references", () => {
  it("parses op://vault/item/field, ignoring a query suffix", () => {
    expect(parseSecretReference("op://Infra/prod-db/password")).toEqual({
      vault: "Infra",
      item: "prod-db",
      field: "password",
    });
    expect(
      parseSecretReference(
        "op://Infra/deploy key/private key?ssh-format=openssh",
      ),
    ).toEqual({ vault: "Infra", item: "deploy key", field: "private key" });
    expect(parseSecretReference("op://Infra/db/admin/password")).toEqual({
      vault: "Infra",
      item: "db",
      section: "admin",
      field: "password",
    });
    expect(parseSecretReference("op://a/b/c/d/e")).toBeNull();
    expect(parseSecretReference("op://a//c")).toBeNull();
    expect(parseSecretReference("op://Infra/only-two")).toBeNull();
    expect(parseSecretReference("https://x")).toBeNull();
    expect(parseSecretReference("op://Infra/%E0%A4%A/password")).toBeNull();
  });
});

describe("testConnectSource", () => {
  it("returns the vault count when the token is valid", async () => {
    const fetch = vi.fn().mockResolvedValue(
      jsonResponse([
        { id: "v1", name: "Infra" },
        { id: "v2", name: "Dev" },
      ]),
    ) as unknown as PluginFetch;

    const count = await testConnectSource(fetch, {
      baseUrl: "https://connect.internal",
      token: "tok",
      allowedPrivateHosts: ["connect.internal"],
    });
    expect(count).toBe(2);
    expect(fetch).toHaveBeenCalledWith(
      "https://connect.internal/v1/vaults",
      expect.objectContaining({
        headers: { Authorization: "Bearer tok" },
        allowPrivateHosts: ["connect.internal"],
      }),
    );
  });

  it("throws when the server answers with a non-2xx status", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(jsonResponse([], 401)) as unknown as PluginFetch;

    await expect(
      testConnectSource(fetch, {
        baseUrl: "https://connect.internal",
        token: "bad",
        allowedPrivateHosts: [],
      }),
    ).rejects.toThrow(/HTTP 401/);
  });
});

describe("resolveConnectReference", () => {
  it("resolves a field by label across vault, item and field lookups", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([{ id: "vid", name: "Infra" }]))
      .mockResolvedValueOnce(jsonResponse([{ id: "iid", title: "prod-db" }]))
      .mockResolvedValueOnce(
        jsonResponse({
          fields: [{ id: "f1", label: "password", value: "s3cret" }],
        }),
      ) as unknown as PluginFetch;

    const value = await resolveConnectReference(
      fetch,
      {
        baseUrl: "https://connect.internal",
        token: "tok",
        allowedPrivateHosts: [],
      },
      { vault: "Infra", item: "prod-db", field: "password" },
    );
    expect(value).toBe("s3cret");
  });

  it("reads the field of the named section, and escapes names in the filter", async () => {
    const fields = [
      {
        id: "a",
        label: "password",
        value: "root",
        section: { id: "s1", label: "Root" },
      },
      {
        id: "b",
        label: "password",
        value: "admin",
        section: { id: "s2", label: "Admin" },
      },
      { id: "c", label: "empty", value: "" },
    ];
    const fetch = vi.fn(async (url: string) => {
      const { pathname } = new URL(url);
      if (pathname === "/v1/vaults")
        return jsonResponse([{ id: "vid", name: 'a\\"b' }]);
      if (pathname.endsWith("/items"))
        return jsonResponse([{ id: "iid", title: "db" }]);
      return jsonResponse({ fields });
    });
    const source = {
      baseUrl: "https://connect.internal",
      token: "tok",
      allowedPrivateHosts: [],
    };
    const read = (section: string | undefined, field: string) =>
      resolveConnectReference(fetch as unknown as PluginFetch, source, {
        vault: 'a\\"b',
        item: "db",
        section,
        field,
      });
    expect(await read("admin", "password")).toBe("admin");
    expect(await read("s1", "password")).toBe("root");
    await expect(read("other", "password")).rejects.toThrow(/not found/);
    await expect(read(undefined, "empty")).rejects.toThrow(/not found/);
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get("filter")).toBe(
      'title eq "a\\\\\\"b"',
    );
  });

  it("fails clearly when the vault is not found", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([])) as unknown as PluginFetch;

    await expect(
      resolveConnectReference(
        fetch,
        {
          baseUrl: "https://connect.internal",
          token: "tok",
          allowedPrivateHosts: [],
        },
        { vault: "Missing", item: "x", field: "y" },
      ),
    ).rejects.toThrow(/vault "Missing" not found/);
  });
});
