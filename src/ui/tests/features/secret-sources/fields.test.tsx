import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import * as feature from "@/features/secret-sources/index";
import { getPluginComponent } from "@/plugin-host/component-registry";
import { apiStub, locales, manifest, refusal, source } from "./fixtures";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let rendered: RenderedPluginApp | null = null;
let latest: Record<string, string> = {};

afterEach(async () => {
  cleanup();
  await rendered?.deactivate();
  rendered = null;
});

const item = (extra: Record<string, unknown>) => ({
  id: "i",
  name: "x",
  type: "item",
  folder: null,
  path: "x",
  reference: null,
  username: null,
  password: null,
  ...extra,
});

async function open(
  api: ReturnType<typeof apiStub>,
  initial: Record<string, string> = {},
) {
  rendered = await renderWithApp(feature, {
    manifest,
    locales,
    api: api as never,
  });
  const Fields = getPluginComponent("credentials.secretManager")!;
  function Form() {
    const [form, setForm] = useState({
      use: "password",
      password: "",
      privateKey: "",
      passphrase: "",
      username: "",
      ...initial,
    });
    latest = form;
    const set = (key: string) => (value: string) =>
      setForm((before) => ({ ...before, [key]: value }));
    return (
      <Fields
        {...form}
        onUse={set("use")}
        onPassword={set("password")}
        onPrivateKey={set("privateKey")}
        onPassphrase={set("passphrase")}
        onUsername={set("username")}
      />
    );
  }
  render(<Form />);
}

const browse = async () =>
  fireEvent.click(
    await screen.findByRole("button", { name: locales.picker.open }),
  );
const passwordBox = () =>
  screen.findByLabelText(locales.editor.password, {
    selector: "input",
  }) as Promise<HTMLInputElement>;

describe("Secret manager fields", () => {
  it("shows a saved reference and switches to a key with a passphrase", async () => {
    await open(apiStub({ "/": { sources: [] } }), { password: "op://v/i/f" });
    expect((await passwordBox()).value).toBe("op://v/i/f");
    expect(await screen.findByText(locales.picker.noSources)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: locales.editor.key }));
    fireEvent.change(screen.getByLabelText(locales.editor.passphrase), {
      target: { value: "bws://id" },
    });
    expect(latest.use).toBe("key");
    expect(latest.passphrase).toBe("bws://id");
  });

  it("walks folders to a field and keeps the reference as returned", async () => {
    const api = apiStub({
      "/": { sources: [source()] },
      "/s1/items?path=secret%2Ftermix&search=": {
        items: [
          item({ type: "folder", name: "hosts", path: "secret/termix/hosts" }),
        ],
        truncated: false,
      },
      "/s1/items?path=secret%2Ftermix%2Fhosts&search=": {
        items: [item({ name: "web", path: "secret/termix/hosts/web" })],
        truncated: true,
      },
      "/s1/items": refusal({ error: "Could not list", denied: true }),
      "/s1/fields": {
        fields: [
          {
            name: "username",
            reference: "vault://secret/termix/hosts/web#username",
          },
          {
            name: "password",
            reference: "vault://secret/termix/hosts/web#password?source=s1",
          },
        ],
      },
    });
    await open(api);
    await browse();
    // A token that may not list the top says so and takes a path.
    expect(await screen.findByText(locales.picker.denied)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(locales.picker.path), {
      target: { value: "/secret/termix/" },
    });
    fireEvent.click(await screen.findByText("hosts"));
    fireEvent.click(await screen.findByText("web"));
    await screen.findByText("password", { selector: "[data-slot] *" });
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(
      screen.getByText("password", { selector: "[data-slot] *" }),
    );
    expect(latest.password).toBe(
      "vault://secret/termix/hosts/web#password?source=s1",
    );
    expect(latest.username).toBe("vault://secret/termix/hosts/web#username");
  });

  it("says why an item did not open and tries again", async () => {
    const answers: Record<string, unknown> = {
      "/": { sources: [source({ kind: "infisical" })] },
      "/s1/items": { items: [item({ name: "web" })], truncated: false },
      "/s1/fields": refusal({ error: "Gone" }),
    };
    await open(apiStub(answers));
    await browse();
    fireEvent.click(await screen.findByText("web"));
    expect((await screen.findByRole("alert")).textContent).toBe("Gone");
    answers["/s1/fields"] = {
      fields: [{ name: "token", reference: "infisical://web/token" }],
    };
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    fireEvent.click(await screen.findByText("token"));
    expect(latest.password).toBe("infisical://web/token");
  });

  it("says when the sources could not be loaded", async () => {
    await open(apiStub({ "/": new Error("off") }));
    expect(await screen.findByText(locales.loadFailed)).toBeTruthy();
    expect(screen.queryByText(locales.picker.noSources)).toBeNull();
  });

  it("takes a ready reference straight from a row", async () => {
    await open(
      apiStub({
        "/": { sources: [source({ kind: "bitwarden-sm" })] },
        "/s1/items": {
          items: [item({ name: "db", reference: "bws://abc" })],
          truncated: false,
        },
      }),
    );
    await browse();
    fireEvent.click(await screen.findByText("db"));
    expect(latest.password).toBe("bws://abc");
  });

  it("offers to unlock a locked vault", async () => {
    await open(
      apiStub({
        "/": { sources: [source({ kind: "bitwarden-vault" })] },
        "/s1/items": refusal({ locked: true }),
      }),
    );
    await browse();
    fireEvent.click(
      await screen.findByRole("button", { name: locales.unlock.toggle }),
    );
    expect(rendered!.shellCalls.map((call) => call.args[0])).toContain(
      "vault-unlock",
    );
  });

  it("tests a typed reference and drops the answer on an edit", async () => {
    const api = apiStub(
      { "/": { sources: [source()] } },
      {
        "/test-reference": { ok: false, status: "not_found", source: "Bao" },
      },
    );
    await open(api, { password: "vault://secret/a#b" });
    fireEvent.click(screen.getByRole("button", { name: locales.test }));
    const message = locales.referenceStatus.not_found.replace(
      "{{source}}",
      "Bao",
    );
    expect(await screen.findByText(message)).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith("/test-reference", {
      reference: "vault://secret/a#b",
    });
    fireEvent.change(await passwordBox(), {
      target: { value: "vault://secret/a#c" },
    });
    expect(screen.queryByText(message)).toBeNull();
  });
});
