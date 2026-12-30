import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/sso/index";
import { manifest as manifestJson } from "../../../../backend/features/sso/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["sso"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

const OIDC_FIELDS = {
  client_id: "termix",
  issuer_url: "https://idp.example",
  authorization_url: "https://idp.example/authorize",
  token_url: "https://idp.example/token",
};

const providers = {
  providers: [
    {
      id: 3,
      name: "Keycloak",
      type: "oidc",
      enabled: true,
      displayOrder: 0,
      legacyCallback: true,
      config: { client_id: "termix" },
      hasClientSecret: true,
      redirectUri: "https://termix.test/users/oidc/callback",
    },
  ],
  newRedirectUri: "https://termix.test/plugin-api/sso/callback",
};

describe(`${manifest.id} activate`, () => {
  it("registers the linked accounts and provider settings; Termix draws the sign in buttons", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.loginMethods()).toEqual(["oidc"]);
    expect(rendered.registered.settingsComponents()).toEqual(["providers"]);
  });

  it("opens the provider in its own tab to link an account", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: vi.fn(async () => ({
          data: {
            allowed: true,
            providers: [{ id: "3", label: "Keycloak", linked: false }],
          },
        })),
        post: vi.fn(async () => ({
          data: {
            redirectUrl: "https://termix.test/plugin-api/sso/links/go/t",
          },
        })),
      } as never,
    });
    rendered.renderEnrollment("oidc");
    fireEvent.click(await screen.findByText(locales.links.link));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(
        "https://termix.test/plugin-api/sso/links/go/t",
        "_blank",
      ),
    );
    open.mockRestore();
  });

  it("shows the result of a link finished in the other tab", async () => {
    const { toast } = await import("sonner");
    const success = vi.spyOn(toast, "success");
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: vi.fn(async () => ({
          data: { allowed: true, providers: [], result: "linked" },
        })),
      } as never,
    });
    rendered.renderEnrollment("oidc");
    await waitFor(() =>
      expect(success).toHaveBeenCalledWith(locales.links.linked),
    );
    success.mockRestore();
  });

  it("lists providers with the redirect URI to register", async () => {
    const get = vi.fn(async () => ({ data: providers }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get } as never,
    });
    rendered.renderSettingsComponent("providers");
    expect(await screen.findByText("Keycloak")).toBeTruthy();
    expect(
      screen.getByText("https://termix.test/users/oidc/callback"),
    ).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/providers");
  });

  it("adds a provider and never sends an empty secret", async () => {
    const get = vi.fn(async () => ({
      data: { providers: [], newRedirectUri: providers.newRedirectUri },
    }));
    const post = vi.fn(async () => ({ data: {} }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get, post } as never,
    });
    rendered.renderSettingsComponent("providers");
    fireEvent.click(await screen.findByText(locales.providers.add));
    fireEvent.change(
      screen.getByPlaceholderText(locales.providers.namePlaceholder),
      { target: { value: "Corp" } },
    );
    fireEvent.change(screen.getByPlaceholderText("your-client-id"), {
      target: { value: "termix" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // The secret and the addresses are still empty: it says so, and waits.
    expect(await screen.findAllByText(locales.providers.needed)).toHaveLength(
      4,
    );
    expect(post).not.toHaveBeenCalled();
    for (const [placeholder, value] of [
      ["your-client-secret", "s3cret"],
      ["https://provider", OIDC_FIELDS.issuer_url],
      ["https://provider/oauth2/auth", OIDC_FIELDS.authorization_url],
      ["https://provider/oauth2/token", OIDC_FIELDS.token_url],
    ]) {
      fireEvent.change(screen.getByPlaceholderText(placeholder), {
        target: { value },
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [path, body] = post.mock.calls[0] as unknown as [
      string,
      { name: string; type: string; config: Record<string, string> },
    ];
    expect(path).toBe("/providers");
    expect(body).toMatchObject({ name: "Corp", type: "oidc" });
    expect(body.config).toMatchObject({
      client_id: "termix",
      client_secret: "s3cret",
      saml_entry_point: "",
    });
    expect(body.config).not.toHaveProperty("saml_sp_private_key");
  });

  it("sends cleared fields so they are cleared on the server", async () => {
    const withAdminGroup = {
      ...providers,
      providers: [
        {
          ...providers.providers[0],
          config: { ...OIDC_FIELDS, admin_group: "admins" },
        },
      ],
    };
    const get = vi.fn(async () => ({ data: withAdminGroup }));
    const put = vi.fn(async () => ({ data: {} }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get, put } as never,
    });
    rendered.renderSettingsComponent("providers");
    fireEvent.click(await screen.findByLabelText(locales.providers.edit));
    fireEvent.change(await screen.findByDisplayValue("admins"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    const [path, body] = put.mock.calls[0] as unknown as [
      string,
      { config: Record<string, string> },
    ];
    expect(path).toBe("/providers/3");
    expect(body.config.admin_group).toBe("");
    expect(body.config.issuer_url).toBe(OIDC_FIELDS.issuer_url);
    expect(body.config).not.toHaveProperty("client_secret");
  });

  it("saves an edited allowed users list", async () => {
    const withAllowed = {
      ...providers,
      providers: [
        {
          ...providers.providers[0],
          config: { ...OIDC_FIELDS, allowed_users: "a@x.test\nb@x.test" },
        },
      ],
    };
    const get = vi.fn(async () => ({ data: withAllowed }));
    const put = vi.fn(async () => ({ data: {} }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get, put } as never,
    });
    rendered.renderSettingsComponent("providers");
    fireEvent.click(await screen.findByLabelText(locales.providers.edit));
    fireEvent.change(await screen.findByDisplayValue(/a@x.test/), {
      target: { value: "a@x.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    const [, body] = put.mock.calls[0] as unknown as [
      string,
      { config: Record<string, string> },
    ];
    expect(body.config.allowed_users).toBe("a@x.test");
  });

  it.each(["oidc", "saml"])("edits the group roles of %s", async (type) => {
    const get = vi.fn(async () => ({
      data: {
        ...providers,
        providers: [
          {
            ...providers.providers[0],
            type,
            config: {
              ...OIDC_FIELDS,
              saml_entry_point: "https://idp.example/sso",
              saml_idp_cert: "cert",
              role_map: "ops-team:ops",
            },
          },
        ],
      },
    }));
    const put = vi.fn(async () => ({ data: {} }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get, put } as never,
    });
    rendered.renderSettingsComponent("providers");
    fireEvent.click(await screen.findByLabelText(locales.providers.edit));
    const field = await screen.findByDisplayValue("ops-team:ops");
    fireEvent.change(field, { target: { value: "no-role" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findAllByText(/no-role/)).length).toBeGreaterThan(1);
    expect(put).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "dev-team:developers" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    const [, body] = put.mock.calls[0] as unknown as [
      string,
      { config: Record<string, string> },
    ];
    expect(body.config.role_map).toBe("dev-team:developers");
  });

  it("fills in the endpoints from the issuer", async () => {
    const get = vi.fn(async () => ({
      data: {
        ...providers,
        providers: [
          {
            ...providers.providers[0],
            config: { client_id: "termix", issuer_url: "https://idp.example/" },
          },
        ],
      },
    }));
    const post = vi.fn(async () => ({
      data: {
        issuer_url: OIDC_FIELDS.issuer_url,
        authorization_url: OIDC_FIELDS.authorization_url,
        token_url: OIDC_FIELDS.token_url,
      },
    }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get, post } as never,
    });
    rendered.renderSettingsComponent("providers");
    fireEvent.click(await screen.findByLabelText(locales.providers.edit));
    await screen.findByDisplayValue("https://idp.example/");
    fireEvent.click(
      screen.getByRole("button", { name: locales.providers.readIssuer }),
    );
    await screen.findByDisplayValue(OIDC_FIELDS.authorization_url);
    screen.getByDisplayValue(OIDC_FIELDS.token_url);
    expect(post).toHaveBeenCalledWith("/providers/oidc-discovery", {
      issuer_url: "https://idp.example/",
      ca_cert: "",
    });
  });

  it("locks the group roles that OIDC_ROLE_MAP sets", async () => {
    const get = vi.fn(async () => ({
      data: { ...providers, envRoleMap: "ops-team:from-env" },
    }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get } as never,
    });
    rendered.renderSettingsComponent("providers");
    fireEvent.click(await screen.findByLabelText(locales.providers.edit));
    const field = await screen.findByDisplayValue("ops-team:from-env");
    expect((field as HTMLTextAreaElement).disabled).toBe(true);
  });

  it("removes everything on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.loginMethods()).toEqual([]);
    expect(app.registered.settingsComponents()).toEqual([]);
  });
});
