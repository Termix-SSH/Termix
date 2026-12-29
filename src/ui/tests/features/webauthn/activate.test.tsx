import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";

import * as plugin from "@/features/webauthn/index";
import {
  createWebAuthnApi,
  keyStepErrorText,
  setKeySteps,
} from "@/features/webauthn/webauthn-api";
import { manifest } from "../../../../backend/features/webauthn/manifest";
import en from "@/locales/en.json";
import * as browser from "@/auth/webauthn-browser";

const locales = en.features["webauthn"];

let rendered: RenderedPluginApp | null = null;
const webauthn = vi.fn(async () => ({ ok: true }) as Record<string, unknown>);

beforeEach(() => {
  webauthn.mockClear();
  setKeySteps({ webauthn });
  vi.spyOn(browser, "webAuthnSupported").mockReturnValue(true);
});

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  setKeySteps(null);
  vi.unstubAllGlobals();
});

describe(`${manifest.id} activate`, () => {
  it("registers the passkey and security key enrolment screens", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.loginMethods()).toEqual(["passkey"]);
    expect(rendered.registered.secondFactors()).toEqual(["security-key"]);
  });

  it("adds a key and turns the step on in one go", async () => {
    let enabled = false;
    webauthn.mockImplementationOnce(async () => {
      enabled = true;
      return { ok: true };
    });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: vi.fn(async () => ({ data: { enabled, keys: enabled ? 1 : 0 } })),
        post: vi.fn(),
        delete: vi.fn(),
      } as never,
    });
    setKeySteps({ webauthn });
    rendered.renderEnrollment("security-key");
    fireEvent.click(await screen.findByText(locales.securityKey.addKey));
    expect(await screen.findByText(locales.securityKey.on)).toBeTruthy();
    expect(webauthn).toHaveBeenCalledWith("register", {
      name: locales.securityKey.keyName,
      userVerification: "discouraged",
      askAfterPassword: true,
    });
  });

  it("offers no dead button where a key can't work, and says why", async () => {
    vi.stubGlobal("isSecureContext", false);
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: vi.fn(async () => ({ data: { enabled: false, keys: 0 } })),
      } as never,
    });
    rendered.renderEnrollment("security-key");
    const button = await screen.findByText(locales.securityKey.addKey);
    expect(button.closest("button")?.disabled).toBe(true);
    expect(screen.getByText(/keyProblem\.insecure|need https/)).toBeTruthy();
  });

  it("lists passkeys in the enrolment section", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: vi.fn(async () => ({
          data: {
            credentials: [
              {
                id: "p1",
                name: "Laptop",
                backedUp: true,
                transports: [],
                userVerification: "preferred",
                createdAt: "",
              },
            ],
          },
        })),
      } as never,
    });
    rendered.renderEnrollment("passkey");
    expect(await screen.findByText("Laptop")).toBeTruthy();
  });

  it("removes the screens on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.loginMethods()).toEqual([]);
    expect(app.registered.secondFactors()).toEqual([]);
  });
});

describe("webauthn api", () => {
  const status = (enabled: boolean) =>
    vi.fn(async () => ({ data: { enabled, keys: 1 } }));

  it("registers through the shell's key step", async () => {
    await createWebAuthnApi({ get: status(false) } as never).register(
      "Key",
      "required",
    );
    expect(webauthn).toHaveBeenCalledTimes(1);
    expect(webauthn).toHaveBeenCalledWith("register", {
      name: "Key",
      userVerification: "required",
    });
  });

  it("asks for a key that is there before another while the step is on", async () => {
    await createWebAuthnApi({ get: status(true) } as never).register(
      "Spare",
      "preferred",
    );
    expect(webauthn.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      "another-key",
      "register",
    ]);
  });

  it("says why a key step failed", async () => {
    webauthn.mockResolvedValueOnce({ ok: false, error: "Expired" });
    await expect(
      createWebAuthnApi({ get: status(false) } as never).register(
        "Key",
        "required",
      ),
    ).rejects.toThrow("Expired");
  });

  it("treats a closed browser prompt as cancelled", async () => {
    webauthn.mockResolvedValueOnce({ ok: false, closed: true });
    await expect(
      createWebAuthnApi({ get: status(false) } as never).register(
        "Key",
        "required",
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("asks for a tap to remove a key while the step is on", async () => {
    const remove = vi.fn();
    await createWebAuthnApi({
      get: status(true),
      delete: remove,
    } as never).remove("p1");
    expect(webauthn).toHaveBeenCalledWith("remove-key", {
      credentialId: "p1",
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it("removes a key directly while the step is off", async () => {
    const remove = vi.fn(async () => ({ data: {} }));
    await createWebAuthnApi({
      get: status(false),
      delete: remove,
    } as never).remove("p1");
    expect(remove).toHaveBeenCalledWith("credentials/p1");
    expect(webauthn).not.toHaveBeenCalled();
  });

  it("turns the step on and off only with a tap", async () => {
    const api = createWebAuthnApi({} as never);
    await api.setFactor(true);
    expect(webauthn).toHaveBeenLastCalledWith("enable-factor", {});
    await api.setFactor(false);
    expect(webauthn).toHaveBeenLastCalledWith("disable-factor", {});
  });

  it("names the real cause of a failed key step", async () => {
    const t = (key: string) => key;
    const named = (name: string) => Object.assign(new Error("x"), { name });
    expect(keyStepErrorText(named("SecurityError"), t, "no")).toBe(
      "auth.keyProblem.refused",
    );
    expect(keyStepErrorText(named("InvalidStateError"), t, "no")).toBe(
      "auth.keyProblem.known",
    );
    expect(keyStepErrorText(new Error("x"), t, "no")).toBe("no");

    webauthn.mockResolvedValueOnce({ ok: false, closed: true });
    const closed = await createWebAuthnApi({} as never)
      .setFactor(false)
      .catch((error: unknown) => error);
    expect(keyStepErrorText(closed, t, "no")).toBe("auth.keyProblem.noAnswer");

    webauthn.mockResolvedValueOnce({ ok: false, error: "Expired" });
    const refused = await createWebAuthnApi({} as never)
      .setFactor(false)
      .catch((error: unknown) => error);
    expect(keyStepErrorText(refused, t, "no")).toBe("Expired");
  });

  it("refuses key steps on a Termix without them", async () => {
    setKeySteps(null);
    await expect(
      createWebAuthnApi({ get: status(false) } as never).register(
        "Key",
        "required",
      ),
    ).rejects.toThrow(/can't run key steps/);
  });
});
