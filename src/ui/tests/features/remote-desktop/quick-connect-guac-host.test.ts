import { describe, expect, it } from "vitest";
import { quickConnectGuacHost } from "@/features/remote-desktop/quick-connect-guac-host";

// The shape core's Quick Connect builds for a plugin protocol: the switch and
// port in this plugin's host settings, the unsaved login in quickConnectLogin.
function quickHost(protocol: "rdp" | "vnc", extra: Record<string, unknown>) {
  return {
    id: "quick-connect-1",
    name: "admin@10.0.0.2",
    ip: "10.0.0.2",
    pluginSettings: {
      "remote-desktop": {
        [protocol === "rdp" ? "enableRdp" : "enableVnc"]: true,
        [protocol === "rdp" ? "rdpPort" : "vncPort"]:
          protocol === "rdp" ? 3390 : 5901,
      },
    },
    ...extra,
  };
}

describe("quickConnectGuacHost", () => {
  it("carries an RDP quick connect's address and credentials", () => {
    expect(
      quickConnectGuacHost(
        quickHost("rdp", {
          quickConnectLogin: {
            protocol: "rdp",
            username: "admin",
            password: "pw",
            fields: { domain: "CORP" },
          },
        }),
      ),
    ).toMatchObject({
      ip: "10.0.0.2",
      connectionType: "rdp",
      port: 3390,
      username: "admin",
      password: "pw",
      domain: "CORP",
    });
  });

  it("carries the RD Gateway only when one was typed", () => {
    const withFields = (fields: Record<string, string>) =>
      quickConnectGuacHost(
        quickHost("rdp", { quickConnectLogin: { protocol: "rdp", fields } }),
      ).rdpFields;
    expect(
      withFields({
        domain: "CORP",
        "gateway-hostname": "gw.test",
        "gateway-port": "443",
        "gateway-username": "",
      }),
    ).toEqual({ "gateway-hostname": "gw.test", "gateway-port": "443" });
    expect(withFields({ "gateway-port": "443" })).toEqual({});
  });

  it("passes on what an opened .rdp file set, and nothing it does not know", () => {
    const fields = {
      "disable-copy": "true",
      "disable-paste": "true",
      "enable-drive": "false",
      "enable-printing": "false",
      "load-balance-info": "tsv://farm",
      "remote-app": "||word",
    };
    expect(
      quickConnectGuacHost(
        quickHost("rdp", {
          quickConnectLogin: {
            protocol: "rdp",
            fields: { ...fields, "drive-path": "/etc", "kdc-url": "x" },
          },
        }),
      ).rdpFields,
    ).toEqual(fields);
  });

  it("takes a VNC quick connect's login from the VNC fields", () => {
    expect(
      quickConnectGuacHost(
        quickHost("vnc", {
          quickConnectLogin: { protocol: "vnc", password: "vncpw" },
        }),
      ),
    ).toMatchObject({
      connectionType: "vnc",
      port: 5901,
      password: "vncpw",
    });
  });
});

describe("quickConnectGuacHost credential", () => {
  it("passes a saved credential id instead of a secret", () => {
    const host = quickConnectGuacHost({
      id: "quick-connect-2",
      name: "10.0.0.3",
      ip: "10.0.0.3",
      pluginSettings: { "remote-desktop": { enableRdp: true } },
      quickConnectLogin: { protocol: "rdp", credentialId: 4 },
    } as never);
    expect(host).toMatchObject({ credentialId: 4 });
    expect(host.password).toBeUndefined();
  });
});

describe("quickConnectGuacHost RustDesk", () => {
  it("carries the ID, password and own server", () => {
    expect(
      quickConnectGuacHost({
        id: "quick-connect-1",
        name: "422251264",
        ip: "422251264",
        pluginSettings: {
          "remote-desktop": { enableRustdesk: true, rustdeskPort: 21118 },
        },
        quickConnectLogin: {
          protocol: "rustdesk",
          username: "",
          password: "pw",
          fields: { rustdeskIdServer: "10.0.0.9" },
        },
      }),
    ).toMatchObject({
      ip: "422251264",
      connectionType: "rustdesk",
      port: 21118,
      password: "pw",
      rustdeskFields: { rustdeskIdServer: "10.0.0.9" },
    });
  });
});

describe("quickConnectGuacHost RDP sound", () => {
  it.each([
    ["auto", {}],
    ["here", { "disable-audio": false }],
    ["server", { "disable-audio": true, "server-audio": true }],
    ["off", { "disable-audio": true }],
    ["loud", {}],
  ])("turns %s into the host settings", (sound, wanted) => {
    const host = quickConnectGuacHost({
      id: "quick-connect-1",
      name: "pc.lan",
      ip: "pc.lan",
      pluginSettings: { "remote-desktop": { enableRdp: true } },
      quickConnectLogin: { protocol: "rdp", username: "", fields: { sound } },
    } as never);
    expect(JSON.parse(JSON.stringify(host.rdpFields))).toEqual(wanted);
  });
});
