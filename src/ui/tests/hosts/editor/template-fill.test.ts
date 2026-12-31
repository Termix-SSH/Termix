import { describe, expect, it } from "vitest";
import {
  buildHostEditorPayload,
  createHostEditorForm,
} from "@/hosts/editor/host-form-data";
import type { HostEdit } from "@/hosts/editor/host-edit-shape";
import { fillFromTemplate, templateEdit } from "@/hosts/editor/template-fill";
import type { ResolvedHostDefault } from "@/types/host-defaults";

const typed = (form: Partial<HostEdit["form"]> = {}): HostEdit => ({
  form: {
    ...createHostEditorForm(null),
    name: "new",
    ip: "10.0.0.9",
    ...form,
  },
  protocols: { enableSsh: true },
});
const web = {
  username: "deploy",
  sshPort: 2222,
  folder: "Web",
  tags: ["prod"],
  notes: "from web",
  color: "#ff0000",
  authType: "credential",
  credentialId: 7,
  jumpHosts: [{ hostId: 3 }],
  sshOptions: { agentForwarding: true, agentAsk: false },
  pluginSettings: { docker: { enableDocker: true } },
  defaultOverrides: {
    core: ["username", "sshPort", "auth", "jumpHosts", "agentForwarding"],
    docker: ["enableDocker"],
  },
};
const db = { notes: "from db", defaultOverrides: { core: [] } };
const resolved = (values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      { value, source: { level: "user" } } as unknown as ResolvedHostDefault,
    ]),
  );
const edit = (
  now: HostEdit,
  form: Partial<HostEdit["form"]>,
  own: string[] = [],
): HostEdit => ({
  ...now,
  form: {
    ...now.form,
    ...form,
    defaultOverrides: {
      ...now.form.defaultOverrides,
      core: [...(now.form.defaultOverrides?.core ?? []), ...own],
    },
  },
});

describe("filling the host form from a template", () => {
  it("shows an empty setup as an empty form", () => {
    const { form, protocols } = templateEdit({ defaultOverrides: {} });
    expect(form).toEqual(createHostEditorForm(null));
    expect(protocols.enableSsh).toBe(true);
  });

  it("fills everything but the name and address", () => {
    const { form, protocols } = fillFromTemplate(typed(), web, null, {}).edit;
    const payload = buildHostEditorPayload(form, protocols);
    expect(payload).toMatchObject({
      name: "new",
      ip: "10.0.0.9",
      username: "deploy",
      sshPort: 2222,
      folder: "Web",
      tags: ["prod"],
      notes: "from web",
      color: "#ff0000",
      authType: "credential",
      credentialId: 7,
      jumpHosts: [{ hostId: 3 }],
      sshOptions: { agentForwarding: true, agentAsk: false },
    });
    expect(form.pluginSettings.docker).toEqual({ enableDocker: true });
    expect(form.defaultOverrides?.core).toEqual(
      expect.arrayContaining(web.defaultOverrides.core),
    );
    expect(form.defaultOverrides?.docker).toEqual(["enableDocker"]);
  });

  it("leaves what follows a default to the defaults of the folder", () => {
    const defaults = resolved({
      "core.username": "admin",
      "core.keepaliveInterval": 15,
    });
    const { form } = fillFromTemplate(typed(), db, null, defaults).edit;
    expect(form.username).toBe("admin");
    expect(form.keepaliveInterval).toBe(15);
    expect(form.defaultOverrides?.core ?? []).toEqual([]);
    expect(
      fillFromTemplate(typed(), web, null, defaults).edit.form.username,
    ).toBe("deploy");
  });

  it("keeps a folder that was already chosen", () => {
    const { form } = fillFromTemplate(
      typed({ folder: "Mine" }),
      web,
      null,
      {},
    ).edit;
    expect(form.folder).toBe("Mine");
    expect(form.notes).toBe("from web");
  });

  it("takes back only what the last template set", () => {
    const start = edit(typed({ notes: "typed", pin: true }), {});
    const first = fillFromTemplate(start, web, null, {});
    const changed = edit(first.edit, { username: "me", icon: "x" });
    const second = fillFromTemplate(changed, db, first.fill, {});
    expect(second.edit.form).toMatchObject({
      username: "me",
      icon: "x",
      pin: true,
      notes: "from db",
      folder: "",
      tags: [],
      color: null,
      authType: "password",
      credentialId: "",
      jumpHosts: [],
    });
    expect(second.edit.form.defaultOverrides?.core).toEqual(["username"]);
    const none = fillFromTemplate(second.edit, null, second.fill, {});
    expect(none.fill).toBeNull();
    expect(none.edit.form).toMatchObject({ notes: "typed", username: "me" });
  });

  it("does not take a default that changed for something typed", () => {
    const old = resolved({ "core.username": "old" });
    const first = fillFromTemplate(typed(), db, null, old);
    const moved = edit(first.edit, { username: "newer" });
    const second = fillFromTemplate(
      moved,
      web,
      first.fill,
      resolved({ "core.username": "newer" }),
    );
    expect(second.edit.form.username).toBe("deploy");
  });

  it("keeps a typed password over every choice", () => {
    const first = fillFromTemplate(typed(), web, null, {});
    const withSecret = edit(first.edit, { password: "mine" });
    const second = fillFromTemplate(withSecret, db, first.fill, {});
    expect(second.edit.form).toMatchObject({
      authType: "password",
      credentialId: "",
      password: "mine",
    });
  });
});
