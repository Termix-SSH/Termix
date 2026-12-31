import { describe, expect, it } from "vitest";
import { validateHostForm } from "@/hosts/editor/host-validation";

describe("validateHostForm", () => {
  it("needs an address", () => {
    expect(
      validateHostForm({ ip: " ", sshPort: 22 }, { enableSsh: true }),
    ).toEqual({
      ip: "manage.errorAddressRequired",
    });
  });

  it("checks the SSH port only when SSH is on", () => {
    expect(
      validateHostForm({ ip: "h", sshPort: 70000 }, { enableSsh: true }),
    ).toEqual({ sshPort: "manage.errorPortRange" });
    expect(
      validateHostForm({ ip: "h", sshPort: 70000 }, { enableSsh: false }),
    ).toEqual({});
  });

  it("stops a save that would drop a web page, while they are on", () => {
    const form = (enableWebUi: boolean, port: number) => ({
      ip: "h",
      sshPort: 22,
      pluginSettings: {
        "web-endpoint": {
          enableWebUi,
          webUiConfig: { endpoints: [{ id: "a", label: "NAS", port }] },
        },
      },
    });
    const ssh = { enableSsh: true };
    expect(validateHostForm(form(true, 0), ssh)).toEqual({
      webPages: "features.web-endpoint.form.hasErrors",
    });
    expect(validateHostForm(form(true, 443), ssh)).toEqual({});
    expect(validateHostForm(form(false, 0), ssh)).toEqual({});
  });

  it("checks the wake fields once there is a MAC address", () => {
    const check = (values: Record<string, unknown>) =>
      validateHostForm(
        { ip: "h", sshPort: 22, pluginSettings: { "wake-on-lan": values } },
        { enableSsh: true },
      ).wake;
    expect(check({ macAddress: "01-23-45-67-89-AB" })).toBeUndefined();
    expect(check({ macAddress: "nope" })).toBe(
      "features.wake-on-lan.form.badMac",
    );
    expect(
      check({ macAddress: "0123456789ab", broadcastAddress: "10.0.0" }),
    ).toBe("features.wake-on-lan.form.badBroadcast");
    expect(check({ macAddress: "", broadcastAddress: "x" })).toBeUndefined();
  });
});
