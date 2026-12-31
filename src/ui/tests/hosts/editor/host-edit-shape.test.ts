import { describe, expect, it } from "vitest";
import { mergeEdits } from "@/edit-conflict/merge";
import { hostEditShape, type HostEdit } from "@/hosts/editor/host-edit-shape";
import { hostPartLabel, hostPartText } from "@/hosts/editor/host-part-text";
import {
  createHostEditorForm,
  type HostEditorForm,
} from "@/hosts/editor/host-form-data";
import type { Host } from "@/types/ui-types";

const host = {
  id: "1",
  name: "web",
  ip: "10.0.0.1",
  port: 22,
  username: "root",
  authType: "password",
  hasPassword: true,
  folder: "prod",
  pluginSettings: { docker: { enableDocker: true, socket: "/a" } },
  protocolAuth: { rdp: { authType: "direct", username: "u" } },
  defaultOverrides: { core: ["username"], docker: [] },
} as unknown as Host;

const base: HostEdit = {
  form: createHostEditorForm(host),
  protocols: { enableSsh: true, enableRdp: false },
};
const edit = (
  form: Partial<HostEditorForm>,
  protocols: Record<string, boolean> = {},
): HostEdit => ({
  form: { ...base.form, ...form },
  protocols: { ...base.protocols, ...protocols },
});
const merge = (mine: HostEdit, theirs: HostEdit, changed: string[] = []) =>
  mergeEdits(hostEditShape, base, mine, theirs, changed);

describe("merging two edits of a host", () => {
  it("has nothing to say about the same host", () => {
    expect(merge(base, base)).toMatchObject({ taken: [], conflicts: [] });
  });

  it("covers every field of the form", () => {
    const skipped = ["tagInput", "keySubTab", "defaultOverrides"];
    const read = JSON.stringify(
      hostEditShape.parts(base).map((part) => {
        const marked = Object.fromEntries(
          Object.keys(base.form).map((key) => [
            key,
            key === "pluginSettings" || key === "protocolAuth"
              ? { x: { [`<${key}>`]: `<${key}>` } }
              : `<${key}>`,
          ]),
        ) as unknown as HostEditorForm;
        return hostEditShape.read({ ...base, form: marked }, part);
      }),
    );
    for (const key of Object.keys(base.form)) {
      if (skipped.includes(key)) continue;
      if (key === "pluginSettings" || key === "protocolAuth") continue;
      expect(read, key).toContain(`<${key}>`);
    }
  });

  it("puts a login, a tool setting and a switch from two people together", () => {
    const merged = merge(
      edit({ name: "mine", notes: "mine" }),
      edit(
        {
          authType: "key",
          key: "existing_key",
          pluginSettings: { docker: { enableDocker: true, socket: "/b" } },
        },
        { enableRdp: true },
      ),
    );
    expect(merged.conflicts).toEqual([]);
    expect(merged.taken.sort()).toEqual([
      "login",
      "pluginSettings.docker.socket",
      "protocols.enableRdp",
    ]);
    expect(merged.value.protocols.enableRdp).toBe(true);
    expect(merged.value.form).toMatchObject({
      name: "mine",
      authType: "key",
      pluginSettings: { docker: { enableDocker: true, socket: "/b" } },
    });
  });

  it("asks when a password was typed here and saved there", () => {
    const mine = edit({ password: "typed" });
    expect(merge(mine, base, ["password"]).conflicts).toEqual(["login"]);
    expect(merge(base, base, ["protocolAuth.rdp.password"]).taken).toEqual([
      "protocolAuth.rdp",
    ]);
  });

  it("follows a default again when the taken value does", () => {
    const merged = merge(
      base,
      edit({ username: "deploy", defaultOverrides: { core: ["sshPort"] } }),
    );
    expect(merged.value.form.username).toBe("deploy");
    expect(merged.value.form.defaultOverrides).toEqual({
      core: [],
      docker: [],
    });
  });

  it("drops a tool setting the other person removed", () => {
    const merged = merge(
      base,
      edit({ pluginSettings: { docker: { enableDocker: true } } }),
    );
    expect(merged.value.form.pluginSettings.docker).toEqual({
      enableDocker: true,
    });
  });
});

describe("the text of a part", () => {
  const t = ((key: string, options?: { defaultValue?: string }) =>
    options?.defaultValue ?? key) as never;
  const names = {
    plugins: [
      {
        id: "docker",
        contributes: {
          settings: {
            host: {
              enableKey: "enableDocker",
              enableLabelKey: "on",
              fields: [
                { key: "socket", type: "string", labelKey: "socket" },
                { key: "token", type: "secret", labelKey: "token" },
              ],
            },
          },
        },
      },
    ] as never,
    hosts: [{ id: "7", name: "jump" }] as Host[],
    credentials: [{ id: "3", name: "Main key", username: "" }],
    findMethod: () => undefined,
  };
  const text = (form: Partial<HostEditorForm>, part: string) =>
    hostPartText(t, names, edit(form), part);

  it("names hosts and credentials", () => {
    expect(text({ jumpHosts: [{ hostId: "7" }] }, "jumpHosts")).toBe("jump");
    expect(text({ parentHostId: "7" }, "placement")).toBe("jump");
    expect(text({}, "placement")).toBe("prod");
    expect(text({ authType: "credential", credentialId: "3" }, "login")).toBe(
      "Main key",
    );
  });

  it("never holds a secret", () => {
    const secret = "s3cret";
    const form: Partial<HostEditorForm> = {
      password: secret,
      sudoPassword: secret,
      key: secret,
      useSocks5: true,
      socks5Host: "proxy",
      socks5Password: secret,
      environmentVariables: [{ key: "TOKEN", value: secret }],
      pluginSettings: { docker: { token: secret }, other: { x: secret } },
      protocolAuth: {
        rdp: {
          authType: "direct",
          credentialId: "",
          username: "u",
          password: secret,
          fields: { a: secret },
        },
      },
    };
    for (const part of hostEditShape.parts(edit(form)))
      expect(String(text(form, part)), part).not.toContain(secret);
    expect(text(form, "environmentVariables")).toBe("TOKEN");
  });

  it("has a label for every part of the form", () => {
    for (const part of hostEditShape.parts(base)) {
      const label = hostPartLabel(t, names.plugins, part);
      if (!part.includes(".")) expect(label, part).toContain(".");
      expect(label).toBeTruthy();
    }
  });
});
