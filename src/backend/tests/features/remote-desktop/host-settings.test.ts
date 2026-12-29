import { describe, expect, it } from "vitest";
import {
  hostPayloadLegacy,
  normalizeImportedHost,
  overDefaults,
  userDefaultParams,
} from "../../../features/remote-desktop/host-settings.js";

describe("normalizeImportedHost", () => {
  it("preserves a saved RDP auto reconnect opt-out on import", () => {
    expect(
      normalizeImportedHost({
        pluginSettings: { "remote-desktop": { rdpAutoReconnect: false } },
      }),
    ).toEqual({ rdpAutoReconnect: false });
  });

  it("reads an ARD host's switch and port", () => {
    expect(
      normalizeImportedHost({
        pluginSettings: {
          "remote-desktop": { enableArd: true, ardPort: 5901 },
        },
      }),
    ).toEqual({ enableArd: true, ardPort: 5901 });
    expect(
      normalizeImportedHost({ connectionType: "ard", port: 5902 }),
    ).toEqual({ enableArd: true, ardPort: 5902 });
  });

  it("reads a Termix export's pluginSettings", () => {
    expect(
      normalizeImportedHost({
        pluginSettings: {
          "remote-desktop": {
            enableVnc: true,
            vncPort: 5901,
            guacamoleConfig: { cursor: "local" },
          },
        },
      }),
    ).toEqual({
      enableVnc: true,
      vncPort: 5901,
      guacamoleConfig: { cursor: "local" },
    });
  });

  it("drops options that are gone and maps old security", () => {
    expect(
      normalizeImportedHost({
        pluginSettings: {
          "remote-desktop": {
            enableRdp: true,
            rdpSecurity: "nla-ext",
            guacamoleConfig: { dpi: 120, "enable-gfx": true },
          },
        },
      }),
    ).toEqual({
      enableRdp: true,
      rdpSecurity: "nla",
      guacamoleConfig: { dpi: 120 },
    });
  });

  it("reads the flat fields hosts had before 2.9.0", () => {
    expect(
      normalizeImportedHost({
        enableRdp: true,
        rdpPort: "3390",
        security: "nla",
        ignoreCert: 1,
        guacamoleConfig: JSON.stringify({ dpi: 120 }),
        enableTerminalToolbar: false,
      }),
    ).toEqual({
      enableRdp: true,
      rdpPort: 3390,
      rdpSecurity: "nla",
      rdpIgnoreCert: true,
      guacamoleConfig: { dpi: 120 },
      enableToolbar: false,
    });
  });

  it("turns a connectionType-only host into its switch and port", () => {
    expect(
      normalizeImportedHost({ connectionType: "telnet", port: 2323 }),
    ).toEqual({ enableTelnet: true, telnetPort: 2323 });
  });

  it("writes nothing for a plain SSH row", () => {
    expect(
      normalizeImportedHost({ connectionType: "ssh", port: 22 }),
    ).toBeNull();
  });

  it("drops a port out of range", () => {
    expect(normalizeImportedHost({ enableRdp: true, rdpPort: 70000 })).toEqual({
      enableRdp: true,
    });
  });
});

describe("userDefaultParams", () => {
  it("maps the user settings onto connection parameters, skipping inherit", () => {
    expect(
      userDefaultParams({
        colorDepth: "24",
        resizeMethod: "reconnect",
        disableCopy: "on",
        enableWallpaper: "off",
        enableDrive: "inherit",
      }),
    ).toEqual({
      "color-depth": 24,
      "resize-method": "reconnect",
      "disable-copy": true,
      "enable-wallpaper": false,
    });
  });
});

describe("hostPayloadLegacy", () => {
  it("puts each login back in its 2.8 flat shape for older clients", () => {
    expect(
      hostPayloadLegacy(
        {},
        {
          protocolAuth: {
            rdp: {
              authType: "direct",
              credentialId: null,
              username: "admin",
              fields: { domain: "CORP" },
              hasPassword: true,
            },
            vnc: { authType: "credential", credentialId: 4 },
          },
        },
      ),
    ).toEqual({
      rdpAuthType: "direct",
      rdpCredentialId: null,
      rdpUser: "admin",
      hasRdpPassword: true,
      rdpDomain: "CORP",
      domain: "CORP",
      vncAuthType: "credential",
      vncCredentialId: 4,
    });
  });

  it("adds nothing for a host without logins", () => {
    expect(hostPayloadLegacy({}, {})).toBeNull();
  });
});

it("preserves an imported RDP resize opt-out", () => {
  expect(
    normalizeImportedHost({
      pluginSettings: { "remote-desktop": { rdpAutoResize: false } },
    }),
  ).toEqual({ rdpAutoResize: false });
});

describe("sound over the display defaults", () => {
  it("reads the server choice of a user default", () => {
    expect(userDefaultParams({ disableAudio: "server" })).toEqual({
      "disable-audio": true,
      "server-audio": true,
    });
    expect(userDefaultParams({ disableAudio: "inherit" })).toEqual({});
  });

  it("keeps what an old default said", () => {
    for (const [saved, off] of [
      ["on", true],
      ["off", false],
    ])
      expect(userDefaultParams({ disableAudio: saved })).toEqual({
        "disable-audio": off,
      });
  });

  const server = { "disable-audio": true, "server-audio": true };
  it.each([
    // An old host that only turned sound off never becomes "on the server".
    [server, { "disable-audio": true }, { "disable-audio": true }],
    [server, { "disable-audio": false }, { "disable-audio": false }],
    [server, { dpi: 96 }, { dpi: 96, ...server }],
    [{ "disable-audio": true }, server, server],
    // An old app turned sound on again and left the new setting alone.
    [
      {},
      { "disable-audio": false, "server-audio": true },
      { "disable-audio": false },
    ],
    [{}, {}, {}],
  ])("%j with %j gives %j", (defaults, own, wanted) => {
    expect(overDefaults(defaults, own)).toEqual(wanted);
  });
});
