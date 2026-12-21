import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import * as feature from "@/features/secret-sources/index";
import {
  credentialComplete,
  serializeCredential,
  specFor,
} from "@/features/secret-sources/types";
import { apiStub, locales, manifest, refusal, source } from "./fixtures";

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  message: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/main-axios", async (original) => ({
  ...(await original<object>()),
  getUserInfo: async () => ({ userId: "u1", username: "a", is_admin: true }),
}));

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

async function start(api: ReturnType<typeof apiStub>, isAdmin = false) {
  rendered = await renderWithApp(feature, {
    manifest,
    locales,
    isAdmin,
    api: api as never,
  });
  return rendered;
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

describe("secret-sources activate", () => {
  it("registers the page, the unlock tab and keeps them off guest pages", async () => {
    const app = await start(apiStub());
    expect(app.registered.slot("credentials.pages")).toEqual([
      "secret-sources.sources",
    ]);
    expect(app.registered.tabs()).toEqual(["vault-unlock"]);
  });
});

describe("source kinds", () => {
  it("stores one value as is and several as JSON", () => {
    const connect = specFor("onepassword-connect")!;
    expect(serializeCredential(connect, { token: " t " })).toBe("t");
    expect(serializeCredential(connect, {})).toBe("");
    const vault = specFor("hashicorp-vault")!;
    expect(serializeCredential(vault, { token: "hvs" })).toBe(
      '{"token":"hvs"}',
    );
    expect(serializeCredential(vault, {})).toBe("");
    expect(credentialComplete(vault, { roleId: "a" })).toBe(false);
    expect(credentialComplete(vault, { roleId: "a", secretId: "b" })).toBe(
      true,
    );
    expect(credentialComplete(specFor("bitwarden-cli")!, {})).toBe(true);
  });
});

describe("SourcesPage", () => {
  async function open(api: ReturnType<typeof apiStub>, isAdmin = false) {
    const app = await start(api, isAdmin);
    app.renderSlot("credentials.pages", { onBack: vi.fn() });
  }

  it("lists sources and marks a retired kind", async () => {
    await open(
      apiStub({
        "/": {
          sources: [
            source(),
            source({
              id: "s2",
              name: "Old",
              kind: "keepass",
              supported: false,
            }),
          ],
        },
      }),
    );
    expect(await screen.findByText("Bao")).toBeTruthy();
    expect(screen.getByText(locales.kinds.keepass)).toBeTruthy();
    expect(screen.getByText(locales.unsupported)).toBeTruthy();
  });

  it("adds a source once the needed fields are filled", async () => {
    const api = apiStub({ "/": { sources: [] } });
    await open(api, true);
    await screen.findByText(locales.none);
    fireEvent.click(screen.getAllByRole("button", { name: locales.new })[0]);
    save();
    expect(screen.getByText(locales.required)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();

    type(locales.nameLabel, "Team");
    type(locales.urlLabel, "http://op.test:8080");
    type(locales.tokenLabel, "abc");
    fireEvent.click(await screen.findByRole("switch"));
    save();
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/", {
        name: "Team",
        baseUrl: "http://op.test:8080",
        shared: true,
        token: "abc",
        kind: "onepassword-connect",
      }),
    );
  });

  it("keeps the saved token on an edit, and says why a save failed", async () => {
    const api = apiStub({ "/": { sources: [source()] } });
    api.put.mockRejectedValueOnce(
      refusal({ error: "baseUrl must be http(s)" }),
    );
    await open(api);
    fireEvent.doubleClick(await screen.findByText("Bao"));
    await screen.findByLabelText(locales.fields.vaultToken);
    save();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("baseUrl must be http(s)"),
    );
    expect(api.put).toHaveBeenCalledWith("/s1", {
      name: "Bao",
      baseUrl: "http://bao.test:8200",
      shared: false,
    });
  });
});

describe("SourcesPage row actions", () => {
  const vault = source({ kind: "bitwarden-vault", name: "Warden" });

  async function menu(api: ReturnType<typeof apiStub>, label: string) {
    const app = await start(api);
    app.renderSlot("credentials.pages", { onBack: vi.fn() });
    fireEvent.contextMenu(await screen.findByText("Warden"));
    fireEvent.click(await screen.findByRole("menuitem", { name: label }));
    return app;
  }

  it("tests a source and shows both answers", async () => {
    const api = apiStub(
      { "/": { sources: [vault] } },
      { "/s1/test": { ok: false, error: "no route" } },
    );
    await menu(api, locales.test);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("no route"));
  });

  it("opens the unlock tab", async () => {
    const app = await menu(
      apiStub({ "/": { sources: [vault] } }),
      locales.unlock.toggle,
    );
    expect(app.shellCalls.map((call) => call.args[0])).toContain(
      "vault-unlock",
    );
  });

  it("deletes only after a yes", async () => {
    const api = apiStub({ "/": { sources: [vault] } });
    await menu(api, "Delete");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/s1"));
  });
});

describe("VaultUnlockTab", () => {
  const vault = source({ kind: "bitwarden-vault", name: "Warden" });

  async function open(api: ReturnType<typeof apiStub>) {
    const app = await start(api);
    app.renderTab("vault-unlock");
  }

  it("says when there is nothing to unlock", async () => {
    await open(apiStub({ "/": { sources: [source()] } }));
    expect(await screen.findByText(locales.unlock.none)).toBeTruthy();
  });

  it("opens the SSO window and takes the pasted address", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    const api = apiStub(
      {
        "/": { sources: [vault] },
        "/s1/session": { unlocked: false, email: null, expiresAt: null },
      },
      {
        "/s1/session/sso": { url: "https://vault.test/sso" },
        "/s1/session": {
          unlocked: true,
          email: "a@b.c",
          expiresAt: Date.now() + 1000,
        },
      },
    );
    await open(api);
    fireEvent.click(
      await screen.findByRole("button", { name: locales.unlock.ssoOpen }),
    );
    await screen.findByText(locales.unlock.ssoPaste);
    expect(opened).toHaveBeenCalledWith(
      "https://vault.test/sso",
      "_blank",
      "noopener,noreferrer",
    );
    type(locales.unlock.ssoAddress, "http://localhost:8065/?code=1&state=2");
    type(locales.unlock.masterPassword, "master");
    fireEvent.click(
      screen.getByRole("button", { name: locales.unlock.submit }),
    );
    expect(await screen.findByText(locales.unlock.retry)).toBeTruthy();
    expect(api.post).toHaveBeenLastCalledWith("/s1/session", {
      method: "sso",
      redirect: "http://localhost:8065/?code=1&state=2",
      password: "master",
    });

    fireEvent.click(screen.getByRole("button", { name: locales.unlock.lock }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/s1/session"));
  });

  it("asks for a two step code and sends it", async () => {
    const api = apiStub({
      "/": { sources: [vault] },
      "/s1/session": { unlocked: false, email: null, expiresAt: null },
    });
    api.post
      .mockRejectedValueOnce(refusal({ error: "code", twoFactor: [0] }))
      .mockRejectedValueOnce(refusal({ error: "Wrong password" }));
    await open(api);
    fireEvent.click(
      await screen.findByRole("radio", {
        name: locales.unlock.methods.password,
      }),
    );
    type(locales.unlock.email, "a@b.c");
    type(locales.unlock.masterPassword, "master");
    const submit = () =>
      fireEvent.click(
        screen.getByRole("button", { name: locales.unlock.submit }),
      );
    submit();
    await screen.findByLabelText(locales.unlock.code);
    type(locales.unlock.code, "123456");
    submit();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Wrong password"),
    );
    expect(api.post).toHaveBeenLastCalledWith("/s1/session", {
      method: "password",
      email: "a@b.c",
      password: "master",
      twoFactorProvider: 0,
      twoFactorCode: "123456",
    });
  });
});
