import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import * as feature from "@/features/vault/index";
import { profilePayload } from "@/features/vault/profile-payload";
import { apiStub, locales, manifest, profile } from "./fixtures";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  vi.restoreAllMocks();
});

const t = locales.profiles;

async function open(api: ReturnType<typeof apiStub>, permissions: string[]) {
  rendered = await renderWithApp(feature, {
    manifest,
    locales,
    permissions,
    api: api as never,
  });
  rendered.renderSlot("credentials.pages", { onBack: vi.fn() });
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("ProfilesPage", () => {
  it("lists profiles of every kind", async () => {
    await open(
      apiStub([
        profile(),
        profile({
          id: 2,
          name: "CA",
          provider: "step-ca",
          shared: true,
          owned: false,
        }),
        profile({ id: 3, name: "Old", provider: "vault" }),
      ]),
      ["vault.use", "vault.share"],
    );
    expect(await screen.findByText("Prod")).toBeTruthy();
    expect(screen.getByText(t.providers.openbao)).toBeTruthy();
    expect(screen.getByText(t.providers["step-ca"])).toBeTruthy();
    expect(screen.getByText(t.providers.vault)).toBeTruthy();
    expect(screen.getByText(t.sharedBadge)).toBeTruthy();
  });

  it("adds a profile once the needed fields are filled", async () => {
    const api = apiStub([]);
    await open(api, ["vault.use", "vault.share"]);
    await screen.findByText(t.none);
    fireEvent.click(screen.getAllByRole("button", { name: t.new })[0]);
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(screen.getByText(t.validationError)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();

    type(t.name, "Lab");
    type(t.vaultAddr, "https://bao:8200");
    type(t.sshRole, "admins");
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/profiles",
        expect.objectContaining({
          name: "Lab",
          provider: "vault",
          sshRole: "admins",
          shared: true,
        }),
      ),
    );
  });

  it("edits a step-ca profile with its own fields", async () => {
    const api = apiStub([
      profile({
        name: "CA",
        provider: "step-ca",
        sshRole: "",
        fingerprint: "ab12",
        provisioner: "keycloak",
      }),
    ]);
    await open(api, ["vault.use"]);
    fireEvent.click(await screen.findByText("CA"));
    fireEvent.doubleClick(screen.queryByText("CA") ?? document.body);
    await screen.findByLabelText(t.fingerprint);
    expect(screen.queryByLabelText(t.sshRole)).toBeNull();
    type(t.provisioner, "sso");
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith(
        "/profiles/1",
        expect.objectContaining({
          provisioner: "sso",
          requireUsernamePrincipal: false,
        }),
      ),
    );
  });

  it("shares and deletes an owned profile", async () => {
    const api = apiStub();
    await open(api, ["vault.use", "vault.share"]);
    await screen.findByText("Prod");
    const menu = async (item: string) => {
      fireEvent.contextMenu(screen.getByText("Prod"));
      fireEvent.click(await screen.findByText(item));
    };
    await menu(t.shareWithAll);
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/profiles/1", { shared: true }),
    );
    await menu(t.delete);
    fireEvent.click(await screen.findByRole("button", { name: /delete/i }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/profiles/1"));
  });

  it("says when the list will not load", async () => {
    const api = apiStub();
    api.get.mockRejectedValue(new Error("down"));
    await open(api, ["vault.use"]);
    expect(await screen.findByText(t.loadFailed)).toBeTruthy();
  });
});

describe("profilePayload", () => {
  const form = {
    name: " CA ",
    provider: "step-ca" as const,
    vaultAddr: "https://ca:9000",
    vaultNamespace: "x",
    oidcMount: "oidc",
    oidcRole: "",
    sshMount: "ssh",
    sshRole: "role",
    validPrincipals: "root",
    keyType: "ssh-ed25519",
    fingerprint: "ab",
    provisioner: "kc",
    requireUsernamePrincipal: true,
    shared: true,
  };

  it("drops signer fields for step-ca and sharing without the permission", () => {
    const body = profilePayload(form, false);
    expect(body).toMatchObject({
      name: "CA",
      sshRole: "",
      sshMount: null,
      oidcMount: null,
      fingerprint: "ab",
    });
    expect(body).not.toHaveProperty("shared");
  });

  it("drops step-ca fields for Vault", () => {
    expect(
      profilePayload({ ...form, provider: "vault" as never }, true),
    ).toMatchObject({
      sshRole: "role",
      fingerprint: null,
      provisioner: null,
      shared: true,
    });
  });
});
