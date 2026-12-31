import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import en from "@/locales/en.json";
import { RestoringSignIn } from "@/auth/RestoringSignIn";

const api = vi.hoisted(() => ({ getRestoringLogins: vi.fn() }));
vi.mock("@/api/auth-methods-api", () => api);

async function renderBanner(onBack = vi.fn()) {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({
    lng: "en",
    resources: { en: { translation: en } },
  });
  render(
    <I18nextProvider i18n={i18n}>
      <RestoringSignIn onBack={onBack} />
    </I18nextProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return onBack;
}

beforeEach(() => {
  vi.useFakeTimers();
  api.getRestoringLogins.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RestoringSignIn", () => {
  it("shows nothing when no login plugin is coming back", async () => {
    api.getRestoringLogins.mockResolvedValue([]);
    await renderBanner();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says a login plugin is still coming back, or could not", async () => {
    api.getRestoringLogins.mockResolvedValue([
      { name: "LDAP", failed: false },
      { name: "Okta", failed: true },
    ]);
    await renderBanner();
    expect(
      screen.getByText(
        "Sign in with LDAP is coming back after the update. Try again in a minute.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Sign in with Okta could not come back after the update. Ask your admin.",
      ),
    ).toBeTruthy();
  });

  it("checks again and tells the screen once the plugin is back", async () => {
    api.getRestoringLogins
      .mockResolvedValueOnce([{ name: "LDAP", failed: false }])
      .mockResolvedValueOnce([]);
    const onBack = await renderBanner();
    expect(onBack).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stops checking once only failed ones are left", async () => {
    api.getRestoringLogins.mockResolvedValue([{ name: "LDAP", failed: true }]);
    await renderBanner();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(api.getRestoringLogins).toHaveBeenCalledTimes(1);
  });
});
