import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import * as feature from "@/features/vault/index";
import { needsSignIn } from "@/features/vault/index";
import { locales, manifest } from "./fixtures";

const copy = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: copy }));

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe("vault activate", () => {
  it("registers the sign-in, the profiles page and the setting", async () => {
    rendered = await renderWithApp(feature, { manifest, locales });
    expect(rendered.registered.settingsComponents()).toEqual(["redirectUri"]);
    expect(rendered.registered.slot("terminal.overlay")).toEqual([
      "vault.signIn",
    ]);
    expect(rendered.registered.slot("credentials.pages")).toEqual([
      "vault.profiles",
    ]);
    expect(rendered.registered.actions()).toContain("vault.profiles");
    await rendered.deactivate();
    expect(rendered.registered.slot("credentials.pages")).toEqual([]);
    rendered = null;
  });

  it("shows and copies both redirect URIs", async () => {
    rendered = await renderWithApp(feature, { manifest, locales });
    rendered.renderSettingsComponent("redirectUri");
    const vault = `${window.location.origin}/plugin-api/vault/oidc/callback`;
    expect(await screen.findByText(vault)).toBeTruthy();
    expect(
      screen.getByText(`${window.location.origin}/plugin-api/step-ca/callback`),
    ).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /copy/i })[0]);
    await waitFor(() => expect(copy).toHaveBeenCalledWith(vault));
  });
});

describe("needsSignIn", () => {
  it("mounts only for certificate hosts and jump chains", () => {
    for (const authType of ["ssh-cert", "vault", "stepca"]) {
      expect(needsSignIn({ host: { authType } })).toBe(true);
    }
    expect(
      needsSignIn({ host: { authType: "key", jumpHosts: [{ hostId: 2 }] } }),
    ).toBe(true);
    expect(needsSignIn({ host: { authType: "password" } })).toBe(false);
    expect(needsSignIn({})).toBe(false);
  });
});
