import { describe, expect, it } from "vitest";
import type { HostEditorSectionProps } from "@/app-api";
import {
  loginOf,
  patchLogin,
  remoteDesktopForm,
} from "@/features/remote-desktop/remote-form";

function sectionProps(form: Record<string, unknown>) {
  const state = { form: { ...form } };
  const props = {
    form: state.form,
    setField: (key: string, value: unknown) => {
      state.form = { ...state.form, [key]: value };
    },
    updateForm: (
      patch: (current: Record<string, unknown>) => Record<string, unknown>,
    ) => {
      state.form = { ...state.form, ...patch(state.form) };
    },
  } as unknown as HostEditorSectionProps;
  return { props, state };
}

describe("remote desktop editor form", () => {
  it("defaults RDP auto reconnect on and persists an explicit opt-out", () => {
    const { props, state } = sectionProps({
      pluginSettings: {
        "remote-desktop": { rdpPort: 3390 },
        other: { keep: true },
      },
    });
    expect(remoteDesktopForm(props).form.rdpAutoReconnect).toBe(true);
    remoteDesktopForm(props).setField("rdpAutoReconnect", false);
    expect(state.form.pluginSettings).toEqual({
      "remote-desktop": { rdpPort: 3390, rdpAutoReconnect: false },
      other: { keep: true },
    });
    const reopened = sectionProps(state.form);
    expect(remoteDesktopForm(reopened.props).form.rdpAutoReconnect).toBe(false);
  });

  it("reads each protocol's login from the host form's protocolAuth", () => {
    const { props } = sectionProps({
      protocolAuth: {
        rdp: {
          authType: "credential",
          credentialId: "4",
          username: "",
          password: "",
          fields: { domain: "CORP" },
        },
        vnc: {
          authType: "direct",
          credentialId: "",
          username: "",
          password: "saved",
          fields: {},
        },
      },
    });
    const { form } = remoteDesktopForm(props);
    expect(form).toMatchObject({
      rdpAuthType: "credential",
      rdpCredentialId: "4",
      domain: "CORP",
      vncPassword: "saved",
      telnetAuthType: "direct",
      telnetUser: "",
    });
  });

  it("writes the tabs' login fields into protocolAuth", () => {
    const { props, state } = sectionProps({});
    const { setField } = remoteDesktopForm(props);
    setField("rdpUser", "admin");
    setField("domain", "CORP");
    setField("telnetAuthType", "credential");

    expect(state.form.protocolAuth).toEqual({
      rdp: {
        authType: "direct",
        credentialId: "",
        username: "admin",
        password: "",
        fields: { domain: "CORP" },
      },
      telnet: {
        authType: "credential",
        credentialId: "",
        username: "",
        password: "",
        fields: {},
      },
    });
  });

  it("keeps other protocols when one changes", () => {
    const current = {
      protocolAuth: { vnc: { ...loginOf(undefined, "vnc"), username: "v" } },
    };
    const next = patchLogin(current, "rdp", "password", "pw");
    expect(next.protocolAuth).toMatchObject({
      vnc: { username: "v" },
      rdp: { password: "pw" },
    });
  });
});

it("defaults RDP resizing on and preserves an explicit opt-out on save and reopen", () => {
  const { props, state } = sectionProps({});
  const editor = remoteDesktopForm(props);
  expect(editor.form.rdpAutoResize).toBe(true);
  editor.setField("rdpAutoResize", false);
  expect(state.form.pluginSettings).toEqual({
    "remote-desktop": { rdpAutoResize: false },
  });
  expect(
    remoteDesktopForm(sectionProps(state.form).props).form.rdpAutoResize,
  ).toBe(false);
});

describe("a RustDesk host's address", () => {
  const start = (ip: string, settings: Record<string, unknown> = {}) =>
    sectionProps({ ip, pluginSettings: { "remote-desktop": settings } });

  it("uses the ID while there is no address", () => {
    const { props, state } = start("");
    remoteDesktopForm(props).setField("rustdeskId", "422 251");
    expect(state.form.ip).toBe("422251");
    remoteDesktopForm(props).setField("rustdeskId", "422 251 264");
    expect(state.form.ip).toBe("422251264");
  });

  it("keeps an address the user typed", () => {
    const { props, state } = start("10.0.0.5");
    remoteDesktopForm(props).setField("rustdeskId", "422251264");
    remoteDesktopForm(props).setField("rustdeskDirect", true);
    expect(state.form.ip).toBe("10.0.0.5");
  });

  it("asks for a real address for direct IP", () => {
    const { props, state } = start("422251264", { rustdeskId: "422251264" });
    remoteDesktopForm(props).setField("rustdeskDirect", true);
    expect(state.form.ip).toBe("");
    remoteDesktopForm(props).setField("rustdeskDirect", false);
    expect(state.form.ip).toBe("422251264");
  });
});
