import { describe, expect, it } from "vitest";
import { usesBuiltinEngine } from "../../../features/remote-desktop/display-gateway.js";
import {
  isRemoteProtocol,
  normalizeImportedHost,
  readHostSettings,
} from "../../../features/remote-desktop/host-settings.js";
import {
  rustdeskSettings,
  typedRustdesk,
} from "../../../features/remote-desktop/rustdesk-settings.js";
import { manifest } from "../../../features/remote-desktop/manifest.js";
import { GuacamoleTokenService } from "../../../features/remote-desktop/token-service.js";

function ctxWith(admin: Record<string, unknown>, host = {}) {
  return {
    settings: {
      get: async (key: string) => admin[key],
      getAll: async () => host,
    },
  } as never;
}

describe("RustDesk hosts", () => {
  it("is a remote protocol", () => {
    expect(isRemoteProtocol("rustdesk")).toBe(true);
    expect(isRemoteProtocol("rustdesk2")).toBe(false);
  });

  it("reads its host settings", async () => {
    const settings = await readHostSettings(
      ctxWith(
        {},
        {
          enableRustdesk: true,
          rustdeskId: " 123 456 789 ",
          rustdeskDirect: false,
        },
      ),
      1,
    );
    expect(settings.enableRustdesk).toBe(true);
    expect(settings.rustdeskId).toBe("123 456 789");
    expect(settings.rustdeskPort).toBe(21118);
    expect(settings.rustdeskIdServer).toBe("");
    expect(settings.rustdeskAllowPlain).toBe(false);
  });

  it("reads the switch for unencrypted direct sessions", async () => {
    const settings = await readHostSettings(
      ctxWith({}, { rustdeskDirect: true, rustdeskAllowPlain: true }),
      1,
    );
    expect(settings.rustdeskAllowPlain).toBe(true);
  });

  it("keeps unencrypted direct sessions off by default", () => {
    const fields = manifest.contributes!.settings!.host!.fields as unknown as {
      key: string;
      default?: unknown;
    }[];
    expect(
      fields.find((entry) => entry.key === "rustdeskAllowPlain"),
    ).toMatchObject({ default: false });
  });

  it("imports the switch for unencrypted direct sessions", () => {
    expect(
      normalizeImportedHost({
        pluginSettings: {
          "remote-desktop": { rustdeskDirect: true, rustdeskAllowPlain: true },
        },
      }),
    ).toEqual({ rustdeskDirect: true, rustdeskAllowPlain: true });
  });

  it("imports its settings", () => {
    expect(
      normalizeImportedHost({
        pluginSettings: {
          "remote-desktop": {
            enableRustdesk: true,
            rustdeskId: "987654321",
            rustdeskIdServer: "rs.example.com",
            rustdeskDirect: false,
          },
        },
      }),
    ).toEqual({
      enableRustdesk: true,
      rustdeskId: "987654321",
      rustdeskIdServer: "rs.example.com",
      rustdeskDirect: false,
    });
  });

  it("always runs in the built-in engine", () => {
    const token = { connection: { type: "rustdesk" as const, settings: {} } };
    expect(usesBuiltinEngine(token, "guacd", () => false)).toBe(true);
  });

  it("round trips a token", () => {
    const tokens = new GuacamoleTokenService();
    const raw = tokens.createRustdeskToken({ "rustdesk-id": "1" });
    expect(tokens.decryptToken(raw)?.connection).toMatchObject({
      type: "rustdesk",
      settings: { "rustdesk-id": "1" },
    });
  });
});

describe("rustdeskSettings", () => {
  const base = {
    hostname: "10.0.0.5",
    port: 21118,
    rustdeskId: "123456789",
    rustdeskDirect: false,
    rustdeskAllowPlain: false,
    rustdeskIdServer: "",
    rustdeskRelayServer: "",
    rustdeskKey: "",
  };

  it("uses the admin's server when the host has none", async () => {
    const out = await rustdeskSettings(
      ctxWith({
        rustdeskIdServer: "rs.example.com",
        rustdeskRelayServer: "relay.example.com",
        rustdeskKey: "KEY=",
      }),
      base,
      "pw",
      { promptedCode: "12 34-56", rustdeskCodecs: "vp9,av1", quality: "low" },
      { "disable-copy": true },
    );
    expect(out).toMatchObject({
      "rustdesk-id": "123456789",
      "id-server": "rs.example.com",
      "relay-server": "relay.example.com",
      "server-key": "KEY=",
      password: "pw",
      code: "123456",
      codecs: "vp9,av1",
      quality: "low",
      "disable-audio": false,
      "disable-copy": true,
      "disable-paste": false,
    });
  });

  it("uses the host's own server, relay and key together", async () => {
    const out = await rustdeskSettings(
      ctxWith({ rustdeskIdServer: "admin", rustdeskKey: "ADMIN=" }),
      { ...base, rustdeskIdServer: "own", rustdeskKey: "OWN=" },
      "pw",
      {},
      {},
    );
    expect(out["id-server"]).toBe("own");
    expect(out["server-key"]).toBe("OWN=");
    expect(out["relay-server"]).toBe("");
  });

  it("allows an unencrypted session only for direct IP", async () => {
    const plain = async (rustdeskDirect: boolean) =>
      (
        await rustdeskSettings(
          ctxWith({}),
          { ...base, rustdeskDirect, rustdeskAllowPlain: true },
          "",
          {},
          {},
        )
      )["allow-plain"];
    expect(await plain(true)).toBe(true);
    expect(await plain(false)).toBe(false);
  });

  it("mutes when the session bar turned the sound off", async () => {
    const out = await rustdeskSettings(
      ctxWith({}),
      base,
      "",
      { sound: false },
      {},
    );
    expect(out["disable-audio"]).toBe(true);
  });

  it("drops codec lists it does not trust", async () => {
    const out = await rustdeskSettings(
      ctxWith({}),
      base,
      "",
      { rustdeskCodecs: "vp9;rm -rf", promptedCode: 5 },
      {},
    );
    expect(out.codecs).toBeUndefined();
    expect(out.code).toBeUndefined();
  });
});

describe("typedRustdesk", () => {
  it("reads an ID with its own server", async () => {
    const typed = await typedRustdesk("422 251 264", 21118, {
      rustdeskIdServer: "10.0.0.9",
      rustdeskKey: "KEY=",
      rustdeskAllowPlain: "true",
    });
    expect(typed!.target).toMatchObject({
      rustdeskId: "422 251 264",
      rustdeskDirect: false,
      rustdeskIdServer: "10.0.0.9",
      rustdeskKey: "KEY=",
    });
    expect(typed!.guard).toEqual({ "termix-typed-servers": "true" });
  });

  it("reads an address as direct IP, with or without a port", async () => {
    const typed = await typedRustdesk("10.0.0.5:9000", 21118, {
      rustdeskIdServer: "rs.example.com",
    });
    expect(typed!.target).toMatchObject({
      hostname: "10.0.0.5",
      port: 9000,
      rustdeskId: "",
      rustdeskDirect: true,
      rustdeskIdServer: "",
    });
    expect(Object.values(typed!.guard)).toEqual(["10.0.0.5"]);
    expect((await typedRustdesk("10.0.0.5", 21118, {}))!.target.port).toBe(
      21118,
    );
  });

  it("refuses this machine as the device, ID server or relay", async () => {
    expect(await typedRustdesk("127.0.0.1", 21118, {})).toBeNull();
    expect(
      await typedRustdesk("1", 21118, { rustdeskIdServer: "127.0.0.1:21116" }),
    ).toBeNull();
    expect(
      await typedRustdesk("1", 21118, {
        rustdeskIdServer: "10.0.0.9",
        rustdeskRelayServer: "169.254.169.254",
      }),
    ).toBeNull();
  });
});
