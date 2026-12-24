import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as ssoManifest } from "../../../../backend/features/sso/manifest.js";
import * as sso from "@/features/sso/index";
import {
  directoryKind,
  directoryUrl,
  type Directory,
} from "@/features/ldap/ldap-api";
import i18n from "@/i18n/i18n";
import strings from "@/locales/en.json";

const ldap = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
};
vi.mock("@/lib/plugin-transport", async (original) => {
  const real = await original<typeof import("@/lib/plugin-transport")>();
  return {
    ...real,
    createPluginApi: (id: string) =>
      id === "ldap" ? ldap : real.createPluginApi(id),
  };
});

const text = strings.features.ldap;
const ssoText = strings.features.sso;

const CORP: Directory = {
  id: 7,
  name: "Corp",
  enabled: true,
  hasBindPassword: true,
  config: {
    host: "dc1.corp.test",
    port: 636,
    useTLS: true,
    bindDN: "cn=svc",
    userSearchBase: "dc=corp,dc=test",
    userSearchFilter: "(sAMAccountName={{username}})",
    usernameAttribute: "sAMAccountName",
  },
};
const LAB: Directory = {
  ...CORP,
  id: 8,
  name: "Lab",
  enabled: false,
  config: {
    ...CORP.config,
    host: "lab.test",
    port: 389,
    useTLS: false,
    startTLS: true,
    userSearchFilter: "(uid={{username}})",
    usernameAttribute: "uid",
  },
};

let rendered: RenderedPluginApp | null = null;
const ssoGet = vi.fn();

beforeEach(() => {
  for (const mock of Object.values(ldap)) mock.mockReset();
  ldap.get.mockImplementation(async (path: string) => ({
    data: {
      providers: path === "/links" ? [{ id: "7", label: "Corp" }] : [CORP, LAB],
    },
  }));
  ldap.post.mockResolvedValue({ data: { ok: true } });
  ldap.put.mockResolvedValue({ data: {} });
  ldap.delete.mockResolvedValue({ data: {} });
  ssoGet.mockReset();
  ssoGet.mockResolvedValue({
    data: { providers: [], newRedirectUri: "https://termix.test/cb" },
  });
  i18n.addResourceBundle("en", "ldap", text, true, true);
});

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

async function show(part: "providers" | "links" = "providers") {
  rendered = await renderWithApp(sso, {
    manifest: ssoManifest as unknown as PluginManifest,
    locales: ssoText,
    api: { get: ssoGet } as never,
  });
  if (part === "links") rendered.renderEnrollment("oidc");
  else rendered.renderSettingsComponent("providers");
}

async function pick(label: string, option: string) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}\\*?$`)), {
    target: { value },
  });
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

async function openNew(type: string) {
  await show();
  fireEvent.click(await screen.findByText(ssoText.providers.add));
  await pick(ssoText.providers.type, type);
}

function fillRequired() {
  fill(text.form.name, "Corp");
  fill(text.form.server, " ldap.corp.test ");
  fill(text.form.bindDn, "cn=svc");
  fill(text.form.bindPassword, " s3cret ");
  fill(text.form.userSearchBase, "ou=people");
}

describe("directories in the provider list", () => {
  it("shows their type and address, next to the SSO providers", async () => {
    await show();
    expect(await screen.findByText("Corp")).toBeTruthy();
    expect(screen.getByText("Active Directory")).toBeTruthy();
    expect(screen.getByText("LDAP")).toBeTruthy();
    expect(screen.getByText("ldaps://dc1.corp.test:636")).toBeTruthy();
    expect(screen.getByText("ldap://lab.test:389")).toBeTruthy();
    expect(screen.queryByText(ssoText.providers.none)).toBeNull();
  });

  it("stay listed when the SSO providers can't be loaded, and the other way", async () => {
    ssoGet.mockRejectedValue(new Error("down"));
    await show();
    expect(await screen.findByText("Corp")).toBeTruthy();
    await rendered!.deactivate();
    document.body.innerHTML = "";

    ldap.get.mockRejectedValue(new Error("down"));
    await show();
    expect(await screen.findByText(ssoText.providers.none)).toBeTruthy();
    expect(screen.getByText(ssoText.providers.add)).toBeTruthy();
  });

  it("are switched, tested and deleted in the row", async () => {
    const { toast } = await import("sonner");
    const success = vi.spyOn(toast, "success");
    const error = vi.spyOn(toast, "error");
    await show();
    const row = (await screen.findByText("Corp")).closest<HTMLElement>(
      "[data-slot=list-card]",
    )!;
    fireEvent.click(within(row).getByLabelText(ssoText.providers.enabled));
    await waitFor(() =>
      expect(ldap.put).toHaveBeenCalledWith("/providers/7", { enabled: false }),
    );

    const test = within(row).getByText(ssoText.providers.test);
    fireEvent.click(test);
    await waitFor(() => expect(success).toHaveBeenCalledWith(text.test.passed));
    expect(ldap.post).toHaveBeenCalledWith("/providers/test", { id: 7 });
    ldap.post.mockResolvedValue({
      data: { ok: false, stage: "tls", error: "self signed" },
    });
    fireEvent.click(test);
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(`${text.test.tls}: self signed`),
    );

    fireEvent.click(within(row).getByLabelText(ssoText.providers.delete));
    press(strings.common.delete);
    await waitFor(() =>
      expect(ldap.delete).toHaveBeenCalledWith("/providers/7"),
    );
    success.mockRestore();
    error.mockRestore();
  });
});

describe("the directory form", () => {
  it("fills in the filters for the picked preset and keeps typed text", async () => {
    await openNew("Active Directory");
    expect(
      screen.getByDisplayValue(/sAMAccountName=\{\{username\}\}/),
    ).toBeTruthy();
    fill(text.form.server, "dc1.corp.test");
    await pick(ssoText.providers.type, "LDAP");
    expect(screen.getByDisplayValue("(uid={{username}})")).toBeTruthy();
    expect(screen.getByDisplayValue("uid")).toBeTruthy();
    expect(screen.getByDisplayValue("dc1.corp.test")).toBeTruthy();
  });

  it("adds a directory over LDAPS and sends the password as typed", async () => {
    await openNew("LDAP");
    fillRequired();
    press("Save");
    await waitFor(() => expect(ldap.post).toHaveBeenCalled());
    const [path, body] = ldap.post.mock.calls[0];
    expect(path).toBe("/providers");
    expect(body).toMatchObject({
      name: "Corp",
      config: {
        host: "ldap.corp.test",
        port: 636,
        useTLS: true,
        startTLS: false,
        tlsSkipVerify: false,
        bindPassword: " s3cret ",
        userSearchFilter: "(uid={{username}})",
      },
    });
  });

  it("moves the port with the encryption, unless one was typed", async () => {
    await openNew("LDAP");
    await pick(text.form.security, "StartTLS");
    expect(screen.getByDisplayValue("389")).toBeTruthy();
    fill(text.fields.port, "3890");
    await pick(text.form.security, text.form.securityNone);
    expect(screen.getByDisplayValue("3890")).toBeTruthy();
    expect(screen.getByText(text.form.securityNoneHint)).toBeTruthy();
    expect(screen.queryByText(text.fields.tlsSkipVerify)).toBeNull();
  });

  it("says what is missing and sends nothing", async () => {
    await openNew("LDAP");
    press("Save");
    expect(await screen.findByText(text.form.required)).toBeTruthy();
    expect(screen.getAllByText(text.form.needed).length).toBe(5);
    fillRequired();
    fill(text.form.adminGroup, "admins");
    press(text.test.button);
    expect(await screen.findByText(text.form.groupBaseNeeded)).toBeTruthy();
    expect(ldap.post).not.toHaveBeenCalled();
  });

  it("tests what is typed and names the part that failed", async () => {
    await openNew("LDAP");
    fillRequired();
    ldap.post.mockResolvedValueOnce({
      data: { ok: false, stage: "bind", error: "Wrong name or password" },
    });
    // The name is only needed to save.
    fill(text.form.name, "");
    press(text.test.button);
    expect(
      await screen.findByText(`${text.test.bind}: Wrong name or password`),
    ).toBeTruthy();
    expect(ldap.post.mock.calls[0][0]).toBe("/providers/test");

    fill(text.form.bindPassword, "right");
    expect(screen.queryByText(/Wrong name or password/)).toBeNull();
    press(text.test.button);
    expect(await screen.findByText(text.test.passed)).toBeTruthy();
  });

  it("edits a saved one without asking for its password again", async () => {
    await show();
    fireEvent.click(
      (await screen.findAllByLabelText(ssoText.providers.edit))[1],
    );
    expect(await screen.findByText(text.fields.secretKeep)).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLButtonElement>(ssoText.providers.type).disabled,
    ).toBe(true);
    fill(text.form.adminGroup, "admins");
    fill(text.form.groupSearchBase, "ou=groups");
    ldap.put.mockRejectedValueOnce({
      response: { data: { error: "port must be between 1 and 65535" } },
    });
    press("Save");
    expect(
      await screen.findByText("port must be between 1 and 65535"),
    ).toBeTruthy();
    press("Save");
    await waitFor(() => expect(ldap.put).toHaveBeenCalledTimes(2));
    const [path, body] = ldap.put.mock.calls[1];
    expect(path).toBe("/providers/8");
    expect(body.config).toMatchObject({
      useTLS: false,
      startTLS: true,
      adminGroup: "admins",
    });
    expect(body.config).not.toHaveProperty("bindPassword");
    await waitFor(() =>
      expect(screen.queryByText(text.fields.secretKeep)).toBeNull(),
    );
  });
});

describe("linked logins", () => {
  it("shows a linked directory without an unlink button", async () => {
    ssoGet.mockResolvedValue({ data: { allowed: true, providers: [] } });
    await show("links");
    expect(await screen.findByText("Corp")).toBeTruthy();
    expect(screen.getByText(ssoText.links.linkedBadge)).toBeTruthy();
    expect(screen.queryByText(ssoText.links.unlink)).toBeNull();
    expect(screen.queryByText(ssoText.links.description)).toBeNull();
  });
});

describe("directory helpers", () => {
  it("tell Active Directory by its login names", () => {
    expect(directoryKind(CORP.config)).toBe("ad");
    expect(directoryKind(LAB.config)).toBe("ldap");
    expect(
      directoryKind({
        ...LAB.config,
        userSearchFilter: "(userPrincipalName={{username}})",
      }),
    ).toBe("ad");
  });

  it("write an address people know", () => {
    expect(directoryUrl({ ...LAB.config, host: "fd00::1" })).toBe(
      "ldap://[fd00::1]:389",
    );
    expect(directoryUrl({ ...LAB.config, host: "ldap://old.test" })).toBe(
      "ldap://old.test",
    );
  });
});
