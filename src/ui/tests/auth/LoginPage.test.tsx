import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { LoginMethodUIProps, SecondFactorUIProps } from "@/app-api";

const authApi = vi.hoisted(() => ({
  loginUser: vi.fn(),
  registerUser: vi.fn(),
  getUserInfo: vi.fn(),
  getCurrentToken: vi.fn(),
  getRegistrationAllowed: vi.fn(),
  getPasswordLoginAllowed: vi.fn(),
  getPasswordResetAllowed: vi.fn(),
  getPasswordRules: vi.fn(),
  getSignInMessage: vi.fn(async () => ""),
  getSetupRequired: vi.fn(),
  initiatePasswordReset: vi.fn(),
  verifyPasswordResetCode: vi.fn(),
  completePasswordReset: vi.fn(),
  requestDesktopAutoSession: vi.fn(),
  requestTrustedProxyLogin: vi.fn(),
}));
const lifecycle = vi.hoisted(() => ({
  checkUserInvite: vi.fn(),
  acceptUserInvite: vi.fn(),
}));
const methodsApi = vi.hoisted(() => ({
  getLoginMethods: vi.fn(),
  getRestoringLogins: vi.fn(async () => []),
  getRememberDeviceAllowed: vi.fn(async () => true),
  submitLoginMethod: vi.fn(),
  startLoginRedirect: vi.fn(),
  verifySecondFactor: vi.fn(),
  challengeSecondFactor: vi.fn(),
  getPublicSecondFactors: vi.fn(async () => [] as unknown[]),
  getWebAuthnLoginOptions: vi.fn(),
}));
const electron = vi.hoisted(() => ({ isElectron: vi.fn(() => false) }));
const appReturn = vi.hoisted(() => ({
  pendingAppReturn: vi.fn((): string | null => null),
  handOffToApp: vi.fn(() => true),
}));
const loginPlugins = vi.hoisted(() => ({
  startLoginPlugins: vi.fn(async (_options?: unknown) => {}),
}));
const versionCheck = vi.hoisted(() => ({ useNewerBuild: vi.fn(() => false) }));
const browser = vi.hoisted(() => ({
  runWebAuthn: vi.fn(async () => ({ id: "cred", response: {} })),
  webAuthnSupported: vi.fn(() => true),
}));

vi.mock("@/api/auth-api", () => authApi);
vi.mock("@/api/user-lifecycle-api", () => lifecycle);
vi.mock("@/api/auth-methods-api", () => methodsApi);
vi.mock("@/lib/electron", () => electron);
vi.mock("@/lib/app-return", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...appReturn,
}));
vi.mock("../../auth/login-plugins", () => loginPlugins);
vi.mock("../../auth/version-check", () => versionCheck);
vi.mock("../../auth/webauthn-browser", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...browser,
}));
vi.mock("../../auth/silent-signin", () => ({
  removeSilentSigninFromSearch: vi.fn(() => ""),
  shouldTriggerSilentSignin: vi.fn(() => false),
}));
vi.mock("@/i18n/i18n", () => ({
  changeAppLanguage: vi.fn(async (code: string) => code),
  normalizeLanguageCode: vi.fn((code: string | null) => code || "en"),
  rememberLoginLanguage: vi.fn((code: string) => code),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts && typeof opts.name === "string") return `${key}:${opts.name}`;
      if (opts && opts.port !== undefined) return `${key}:${opts.port}`;
      if (opts && opts.count !== undefined) return `${key}:${opts.count}`;
      return key;
    },
  }),
}));
const toastMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@/first-run/RestoreBackup", () => ({
  RestoreBackup: ({ onBack }: { onBack: () => void }) => (
    <button onClick={onBack}>restore form</button>
  ),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/components/sonner", () => ({ Toaster: () => null }));

/** Messages under the title are toasts now. */
function toasted(text: string) {
  return waitFor(() =>
    expect(
      [toastMock.error, toastMock.success, toastMock.info].flatMap((fn) =>
        fn.mock.calls.map((call) => call[0]),
      ),
    ).toContain(text),
  );
}

import { ApiError } from "@/api/client";
import { LoginPage } from "../../auth/LoginPage";
import { LoginFrame } from "../../auth/LoginFrame";
import { BrandingContext } from "@/contexts/branding";
import {
  isFirstRunMarked,
  markDesktopManualLogout,
  markSessionEnded,
} from "@/lib/stored-login";
import {
  registerLoginMethod,
  registerSecondFactor,
} from "@/registry/auth-registry";

declare global {
  interface Window {
    IS_ELECTRON_WEBVIEW?: boolean;
  }
}

const OriginalResizeObserver = globalThis.ResizeObserver;
const originalLocation = window.location;

const PASSWORD = {
  id: "password",
  pluginId: "core",
  kind: "form",
  labelKey: "auth.password",
  instances: [{ id: "password", label: "Password" }],
};
const SSO = {
  id: "oidc",
  pluginId: "sso",
  kind: "redirect",
  labelKey: "loginWithSso",
  instances: [{ id: "3", label: "Keycloak" }],
};
const CORP = {
  id: "corp-sso",
  pluginId: "corp",
  kind: "redirect",
  labelKey: "corp.sso",
  instances: [{ id: "a", label: "Corp" }],
};

function apiError(status: number, data: Record<string, unknown> = {}) {
  return Object.assign(new Error(String(data.error ?? "failed")), {
    name: "ApiError",
    status,
    response: { status, data },
  });
}

function renderLogin(onLogin = vi.fn()) {
  render(<LoginPage onLogin={onLogin} />);
  return onLogin;
}

async function typeLogin(name: string, password: string) {
  fireEvent.change(await screen.findByLabelText("common.username"), {
    target: { value: name },
  });
  fireEvent.change(screen.getByLabelText("common.password"), {
    target: { value: password },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "auth.pluginLogin.signIn" }),
  );
}

const restartApp = vi.fn(async () => {});

function setEmbeddedServerStatus(failure: unknown) {
  (window as unknown as { electronAPI?: unknown }).electronAPI = {
    isElectron: true,
    openLogFolder: vi.fn().mockResolvedValue({ success: true }),
    restartApp,
    getEmbeddedServerStatus: vi
      .fn()
      .mockResolvedValue({ running: false, failure }),
  };
}

beforeAll(() => {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterAll(() => {
  globalThis.ResizeObserver = OriginalResizeObserver;
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  delete window.IS_ELECTRON_WEBVIEW;
  electron.isElectron.mockReturnValue(false);
  appReturn.pendingAppReturn.mockReturnValue(null);
  methodsApi.getPublicSecondFactors.mockResolvedValue([]);
  methodsApi.getRememberDeviceAllowed.mockResolvedValue(true);
  versionCheck.useNewerBuild.mockReturnValue(false);
  authApi.getRegistrationAllowed.mockResolvedValue({ allowed: true });
  authApi.getPasswordLoginAllowed.mockResolvedValue({ allowed: true });
  authApi.getPasswordResetAllowed.mockResolvedValue(true);
  authApi.getSignInMessage.mockResolvedValue("");
  authApi.getPasswordRules.mockResolvedValue({
    minLength: 10,
    checkBreached: false,
  });
  authApi.getSetupRequired.mockResolvedValue({ setup_required: false });
  authApi.requestDesktopAutoSession.mockResolvedValue({ kind: "declined" });
  authApi.requestTrustedProxyLogin.mockResolvedValue({ enabled: false });
  authApi.getUserInfo.mockResolvedValue({
    username: "alice",
    userId: "u1",
    is_admin: false,
  });
  methodsApi.getLoginMethods.mockResolvedValue([PASSWORD, SSO, CORP]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
});

describe("login frame", () => {
  it("shows the Termix logo and no report link", async () => {
    renderLogin();
    await screen.findByLabelText("common.username");
    expect(screen.getByRole("img", { name: "Termix" })).toBeTruthy();
    expect(screen.queryByText("diagnostics.troubleSigningIn")).toBeNull();
  });

  it("shows the server's own name and tagline", () => {
    render(
      <BrandingContext.Provider
        value={{
          ready: true,
          appName: "Lab Box",
          tagline: "Ask Ops for access",
          logo: null,
          applyBranding: () => {},
        }}
      >
        <LoginFrame title="Sign in">form</LoginFrame>
      </BrandingContext.Provider>,
    );
    expect(screen.getByText("Lab Box")).toBeTruthy();
    expect(screen.getByText("Ask Ops for access")).toBeTruthy();
  });

  it("centers a provider button that opens its own form", async () => {
    methodsApi.getLoginMethods.mockResolvedValue([
      {
        id: "ldap",
        pluginId: "ldap",
        kind: "form",
        labelKey: "loginWithLdap",
        fields: [{ name: "username", labelKey: "common.username" }],
        instances: [{ id: "1", label: "Testing LDAP" }],
      },
    ]);
    renderLogin();
    const button = await screen.findByRole("button", {
      name: /auth.loginWithProvider/,
    });
    expect(button.className).not.toMatch(/justify-between/);
  });
});

describe("sign in message", () => {
  const note = () => document.querySelector("[data-sign-in-message]");

  it("shows HTML and links as plain text, also on the reset screen", async () => {
    const text = "<b>Staff only</b>\nhttps://example.com";
    authApi.getSignInMessage.mockResolvedValue(text);
    renderLogin();
    await waitFor(() => expect(note()?.textContent).toBe(text));
    expect(note()?.querySelector("*")).toBeNull();
    fireEvent.click(await screen.findByText("auth.forgotPassword"));
    expect(note()?.textContent).toBe(text);
  });

  it("shows nothing when there is none", async () => {
    renderLogin();
    await screen.findByLabelText("common.username");
    expect(note()).toBeNull();
  });

  it("signs in as before when it cannot be loaded", async () => {
    authApi.getSignInMessage.mockRejectedValue(new Error("offline"));
    authApi.loginUser.mockResolvedValue({ success: true, username: "alice" });
    const onLogin = renderLogin();
    await typeLogin("alice", "pw");
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
    expect(note()).toBeNull();
  });
});

describe("password sign in", () => {
  it("signs in and hands the user to the app", async () => {
    authApi.loginUser.mockResolvedValue({ success: true, username: "alice" });
    const onLogin = renderLogin();
    await typeLogin("alice", "pw");
    await waitFor(() =>
      expect(onLogin).toHaveBeenCalledWith("alice", "u1", false),
    );
    expect(authApi.loginUser).toHaveBeenCalledWith("alice", "pw", false);
  });

  it("has the right autocomplete and no auto capitals", async () => {
    renderLogin();
    const user = await screen.findByLabelText("common.username");
    expect(user.getAttribute("autocomplete")).toBe("username");
    expect(user.getAttribute("autocapitalize")).toBe("none");
    expect(
      screen.getByLabelText("common.password").getAttribute("autocomplete"),
    ).toBe("current-password");
  });

  it("asks for a name before sending anything", async () => {
    renderLogin();
    await typeLogin("  ", "pw");
    await toasted("errors.requiredField");
    expect(authApi.loginUser).not.toHaveBeenCalled();
  });

  it("reads the same for a wrong password and an unknown user", async () => {
    authApi.loginUser.mockRejectedValue(
      apiError(401, { error: "Invalid username or password" }),
    );
    renderLogin();
    await typeLogin("nobody", "pw");
    await toasted("auth.errors.wrongLogin");
    cleanup();
    toastMock.error.mockClear();
    renderLogin();
    await typeLogin("alice", "bad");
    await toasted("auth.errors.wrongLogin");
  });

  it("says how long to wait after too many tries", async () => {
    authApi.loginUser.mockRejectedValue(
      apiError(429, { error: "Too many", remainingTime: 90 }),
    );
    renderLogin();
    await typeLogin("alice", "pw");
    await toasted("auth.errors.tooManyWait:2");
  });

  it("explains an account that waits for approval", async () => {
    authApi.loginUser.mockRejectedValue(
      apiError(403, { error: "Pending", code: "account_pending" }),
    );
    renderLogin();
    await typeLogin("alice", "pw");
    await toasted("auth.accountPending");
  });

  it("never shows a server error's own text", async () => {
    authApi.loginUser.mockRejectedValue(
      apiError(500, { error: "SQLITE_BUSY at users.ts:12" }),
    );
    renderLogin();
    await typeLogin("alice", "pw");
    await toasted("errors.loginFailed");
    expect(JSON.stringify(toastMock.error.mock.calls)).not.toMatch(
      /SQLITE_BUSY/,
    );
  });

  it("goes to the second factor and sends the pending token", async () => {
    methodsApi.getPublicSecondFactors.mockResolvedValue([
      {
        id: "totp",
        pluginId: "totp",
        labelKey: "title",
        prompt: { kind: "code", field: "totp_code", length: 6 },
      },
    ]);
    authApi.loginUser.mockResolvedValue({
      success: true,
      requires_totp: true,
      temp_token: "pending-9",
      second_factors: [{ id: "totp", pluginId: "totp", labelKey: "title" }],
    });
    methodsApi.verifySecondFactor.mockResolvedValue({
      success: true,
      username: "alice",
    });
    const onLogin = renderLogin();
    await typeLogin("alice", "pw");
    expect(await screen.findByText("auth.twoFactorAuth")).toBeTruthy();
    const input = await waitFor(() => {
      const found = document.querySelector("form input");
      if (!found) throw new Error("no field yet");
      return found;
    });
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByText("auth.pluginLogin.verify"));
    await waitFor(() =>
      expect(methodsApi.verifySecondFactor).toHaveBeenCalledWith("totp", {
        totp_code: "123456",
        rememberMe: false,
        temp_token: "pending-9",
      }),
    );
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
  });

  it("says a wrong code is the code, and when the step took too long", async () => {
    methodsApi.getPublicSecondFactors.mockResolvedValue([
      {
        id: "totp",
        pluginId: "totp",
        labelKey: "title",
        prompt: { kind: "code", field: "totp_code", length: 6 },
      },
    ]);
    authApi.loginUser.mockResolvedValue({
      success: true,
      requires_totp: true,
      temp_token: "pending-9",
      second_factors: [{ id: "totp", pluginId: "totp", labelKey: "title" }],
    });
    methodsApi.verifySecondFactor
      .mockRejectedValueOnce(apiError(401, { error: "Invalid TOTP code" }))
      .mockRejectedValueOnce(
        apiError(401, { error: "x", code: "login_step_expired" }),
      );
    renderLogin();
    await typeLogin("alice", "pw");
    await screen.findByText("auth.twoFactorAuth");
    const type = async (value: string) => {
      const button = await waitFor(() => {
        const found = screen
          .getByText("auth.pluginLogin.verify")
          .closest("button")!;
        expect(found.disabled).toBe(false);
        return found;
      });
      fireEvent.change(document.querySelector("form input")!, {
        target: { value },
      });
      fireEvent.click(button);
    };
    await type("000000");
    await toasted("auth.errors.wrongCode");
    await type("111111");
    await toasted("auth.errors.stepExpired");
  });

  it("says why the page shows after the session ended", async () => {
    markSessionEnded();
    renderLogin();
    await toasted("errors.sessionExpiredLogin");
  });

  it("hides remember me when the login policy turned it off", async () => {
    renderLogin();
    expect(await screen.findByText("auth.rememberMe")).toBeTruthy();
    cleanup();
    methodsApi.getRememberDeviceAllowed.mockResolvedValueOnce(false);
    renderLogin();
    await screen.findByLabelText("common.username");
    await waitFor(() =>
      expect(screen.queryByText("auth.rememberMe")).toBeNull(),
    );
  });
});

describe("server state", () => {
  it("says so when the server refuses this address, and stops asking", async () => {
    authApi.getSetupRequired.mockRejectedValue(
      new ApiError("no", 403, "ADDRESS_NOT_ALLOWED"),
    );
    renderLogin();
    expect(await screen.findByText("auth.server.refused")).toBeTruthy();
    expect(authApi.getSetupRequired).toHaveBeenCalledOnce();
  });

  it("waits while the server starts, then says it cannot reach it, then recovers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      authApi.getSetupRequired.mockRejectedValue(new Error("502"));
      renderLogin();
      expect(await screen.findByText("auth.server.starting")).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(20000));
      expect(screen.getByText("errors.databaseConnection")).toBeTruthy();
      authApi.getSetupRequired.mockResolvedValue({ setup_required: false });
      await act(() => vi.advanceTimersByTimeAsync(6000));
      expect(await screen.findByLabelText("common.username")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for a reload when the server has a newer build", async () => {
    versionCheck.useNewerBuild.mockReturnValue(true);
    renderLogin();
    expect(await screen.findByText("auth.updated.title")).toBeTruthy();
    expect(screen.queryByLabelText("common.username")).toBeNull();
  });
});

describe("making accounts", () => {
  it("makes the first admin account and marks the first run", async () => {
    authApi.getSetupRequired.mockResolvedValue({ setup_required: true });
    authApi.registerUser.mockResolvedValue({});
    authApi.loginUser.mockResolvedValue({ success: true, username: "root" });
    const onLogin = renderLogin();
    expect(await screen.findByText("auth.firstAdmin.title")).toBeTruthy();
    expect(screen.queryByText("auth.noAccount")).toBeNull();
    fireEvent.change(screen.getByLabelText("common.username"), {
      target: { value: "root" },
    });
    fireEvent.change(screen.getByLabelText("common.password"), {
      target: { value: "secret-one" },
    });
    fireEvent.change(screen.getByLabelText("common.confirmPassword"), {
      target: { value: "secret-one" },
    });
    fireEvent.click(screen.getByText("auth.firstAdmin.create"));
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
    expect(authApi.registerUser).toHaveBeenCalledWith("root", "secret-one");
    expect(isFirstRunMarked()).toBe(true);
  });

  it("offers a restore only on a server without accounts", async () => {
    authApi.getSetupRequired.mockResolvedValue({ setup_required: true });
    renderLogin();
    fireEvent.click(await screen.findByText("auth.firstAdmin.restore"));
    fireEvent.click(await screen.findByText("restore form"));
    expect(await screen.findByText("auth.firstAdmin.title")).toBeTruthy();
    cleanup();
    authApi.getSetupRequired.mockResolvedValue({ setup_required: false });
    renderLogin();
    fireEvent.click(await screen.findByText("auth.signUp"));
    expect(await screen.findByText("auth.registerTitle")).toBeTruthy();
    expect(screen.queryByText("auth.firstAdmin.restore")).toBeNull();
  });

  it("checks the password before sending", async () => {
    renderLogin();
    fireEvent.click(await screen.findByText("auth.signUp"));
    const user = await screen.findByLabelText("common.username");
    expect(user.id).toBe("register-user");
    expect(user.getAttribute("autocapitalize")).toBe("none");
    fireEvent.change(user, { target: { value: "bob" } });
    fireEvent.change(screen.getByLabelText("common.password"), {
      target: { value: "abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "auth.signUp" }));
    expect(await screen.findByText("errors.minLength")).toBeTruthy();
    expect(authApi.registerUser).not.toHaveBeenCalled();
  });

  it("hides sign up when the server does not allow it", async () => {
    authApi.getRegistrationAllowed.mockResolvedValue({ allowed: false });
    renderLogin();
    await screen.findByLabelText("common.username");
    await waitFor(() => expect(screen.queryByText("auth.signUp")).toBeNull());
  });

  it("joins through an invite link", async () => {
    window.history.replaceState({}, "", "/?invite=inv-1");
    lifecycle.checkUserInvite.mockResolvedValue({ valid: true });
    lifecycle.acceptUserInvite.mockResolvedValue({});
    authApi.loginUser.mockResolvedValue({ success: true, username: "bob" });
    authApi.getRegistrationAllowed.mockResolvedValue({ allowed: false });
    const onLogin = renderLogin();
    expect(await screen.findByText("auth.invite.title")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("common.username"), {
      target: { value: "bob" },
    });
    fireEvent.change(screen.getByLabelText("common.password"), {
      target: { value: "secret-one" },
    });
    fireEvent.change(screen.getByLabelText("common.confirmPassword"), {
      target: { value: "secret-one" },
    });
    fireEvent.click(screen.getByRole("button", { name: "auth.signUp" }));
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
    expect(lifecycle.acceptUserInvite).toHaveBeenCalledWith(
      "inv-1",
      "bob",
      "secret-one",
    );
    expect(authApi.registerUser).not.toHaveBeenCalled();
  });

  it("falls back to sign in for a used invite", async () => {
    window.history.replaceState({}, "", "/?invite=old");
    lifecycle.checkUserInvite.mockResolvedValue({ valid: false });
    renderLogin();
    await toasted("auth.inviteInvalid");
    expect(screen.getByText("auth.loginTitle")).toBeTruthy();
  });
});

describe("forgot password", () => {
  it("sends a code, checks it and saves the new password", async () => {
    authApi.initiatePasswordReset.mockResolvedValue({});
    authApi.verifyPasswordResetCode.mockResolvedValue({ tempToken: "tmp" });
    authApi.completePasswordReset.mockResolvedValue({});
    renderLogin();
    fireEvent.click(await screen.findByText("auth.forgotPassword"));
    fireEvent.change(await screen.findByLabelText("common.username"), {
      target: { value: "alice" },
    });
    fireEvent.click(screen.getByText("auth.sendResetCode"));
    expect(await screen.findByText("auth.resetCodeSent")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("auth.resetCode"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByText("auth.verifyCodeButton"));
    fireEvent.change(await screen.findByLabelText("auth.newPassword"), {
      target: { value: "secret-one" },
    });
    fireEvent.change(screen.getByLabelText("auth.confirmNewPassword"), {
      target: { value: "secret-one" },
    });
    fireEvent.click(screen.getByText("auth.resetPasswordButton"));
    await toasted("messages.passwordResetSuccess");
    expect(authApi.completePasswordReset).toHaveBeenCalledWith(
      "alice",
      "tmp",
      "secret-one",
      false,
    );
  });

  it("says when the code was mailed and when the reset deletes data", async () => {
    authApi.initiatePasswordReset.mockResolvedValue({ byEmail: true });
    authApi.verifyPasswordResetCode.mockResolvedValue({
      tempToken: "tmp",
      deletesData: true,
    });
    authApi.completePasswordReset.mockResolvedValue({});
    renderLogin();
    fireEvent.click(await screen.findByText("auth.forgotPassword"));
    fireEvent.change(await screen.findByLabelText("common.username"), {
      target: { value: "alice" },
    });
    fireEvent.click(screen.getByText("auth.sendResetCode"));
    expect(await screen.findByText("auth.resetCodeMailed")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("auth.resetCode"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByText("auth.verifyCodeButton"));
    expect(await screen.findByText("auth.resetDeletesData")).toBeTruthy();
    expect(screen.queryByText("auth.resetKeepsData")).toBeNull();
    for (const label of ["auth.newPassword", "auth.confirmNewPassword"])
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: "secret-one" },
      });
    expect(authApi.completePasswordReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("auth.resetAndDelete"));
    await waitFor(() =>
      expect(authApi.completePasswordReset).toHaveBeenCalledWith(
        "alice",
        "tmp",
        "secret-one",
        true,
      ),
    );
  });

  it("hides the link when reset is off", async () => {
    authApi.getPasswordResetAllowed.mockResolvedValue(false);
    renderLogin();
    await screen.findByLabelText("common.username");
    expect(screen.queryByText("auth.forgotPassword")).toBeNull();
  });
});

describe("local desktop", () => {
  it("shows only a continue panel after a sign out on purpose", async () => {
    electron.isElectron.mockReturnValue(true);
    markDesktopManualLogout();
    renderLogin();
    expect(await screen.findByText("auth.localDesktopSignedOut")).toBeTruthy();
    expect(screen.queryByLabelText("common.username")).toBeNull();
    expect(authApi.getSetupRequired).not.toHaveBeenCalled();
  });

  it("shows a retry panel, never a form, when the local server says no", async () => {
    electron.isElectron.mockReturnValue(true);
    renderLogin();
    expect(
      await screen.findByText("auth.localDesktopUnavailable"),
    ).toBeTruthy();
    expect(screen.queryByLabelText("common.username")).toBeNull();
    expect(screen.queryByText("auth.signUp")).toBeNull();
  });

  it("signs in by itself", async () => {
    electron.isElectron.mockReturnValue(true);
    authApi.requestDesktopAutoSession.mockResolvedValue({
      kind: "success",
      data: { username: "local", userId: "l1", is_admin: true },
    });
    const onLogin = renderLogin();
    await waitFor(() =>
      expect(onLogin).toHaveBeenCalledWith("local", "l1", true),
    );
  });

  it("names the taken port when the local server never came up", async () => {
    electron.isElectron.mockReturnValue(true);
    authApi.requestDesktopAutoSession.mockResolvedValue({ kind: "retry" });
    setEmbeddedServerStatus({ reason: "port-in-use", port: 30001 });
    renderLogin();
    expect(await screen.findByText("errors.embeddedServerFailed")).toBeTruthy();
    expect(
      screen.getByText("messages.embeddedServerPortInUse:30001"),
    ).toBeTruthy();
  });

  it("shows the last log lines for a crash", async () => {
    electron.isElectron.mockReturnValue(true);
    authApi.requestDesktopAutoSession.mockResolvedValue({ kind: "retry" });
    setEmbeddedServerStatus({
      reason: "native-module",
      port: null,
      lines: ["NODE_MODULE_VERSION 148"],
    });
    renderLogin();
    expect(
      await screen.findByText("messages.embeddedServerNativeModule"),
    ).toBeTruthy();
    expect(screen.getByText(/NODE_MODULE_VERSION 148/)).toBeTruthy();
  });

  it("names a data folder it can't use and offers a restart", async () => {
    electron.isElectron.mockReturnValue(true);
    authApi.requestDesktopAutoSession.mockResolvedValue({ kind: "retry" });
    setEmbeddedServerStatus({ reason: "data-folder", port: null });
    renderLogin();
    expect(
      await screen.findByText("messages.embeddedServerDataFolder"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "messages.embeddedServerRestart" }),
    );
    expect(restartApp).toHaveBeenCalledOnce();
  });

  it("keeps the sign up link inside a remote server frame", async () => {
    electron.isElectron.mockReturnValue(true);
    window.IS_ELECTRON_WEBVIEW = true;
    renderLogin();
    expect(await screen.findByText("auth.signUp")).toBeTruthy();
    expect(authApi.requestDesktopAutoSession).not.toHaveBeenCalled();
  });
});

describe("the mobile app and proxies", () => {
  it("sends a proxy login back to the app with a one-time code", async () => {
    appReturn.pendingAppReturn.mockReturnValue("termix-mobile://oidc-callback");
    authApi.requestTrustedProxyLogin.mockResolvedValue({
      enabled: true,
      success: true,
      username: "alice",
      app_code: "code-1",
    });
    const onLogin = renderLogin();
    await waitFor(() =>
      expect(appReturn.handOffToApp).toHaveBeenCalledWith({ code: "code-1" }),
    );
    expect(authApi.getCurrentToken).not.toHaveBeenCalled();
    expect(onLogin).not.toHaveBeenCalled();
  });

  it("signs in through the proxy when no app asked", async () => {
    authApi.requestTrustedProxyLogin.mockResolvedValue({
      enabled: true,
      success: true,
      username: "alice",
    });
    const onLogin = renderLogin();
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
    expect(appReturn.handOffToApp).not.toHaveBeenCalled();
  });

  it("shows the app hand off panel after a password login from the app", async () => {
    appReturn.pendingAppReturn.mockReturnValue("termix-mobile://oidc-callback");
    authApi.loginUser.mockResolvedValue({
      success: true,
      username: "alice",
      app_code: "code-2",
    });
    const onLogin = renderLogin();
    await typeLogin("alice", "pw");
    await waitFor(() =>
      expect(appReturn.handOffToApp).toHaveBeenCalledWith({ code: "code-2" }),
    );
    expect(onLogin).not.toHaveBeenCalled();
  });
});

describe("login methods", () => {
  it("lists every redirect method under the password form", async () => {
    renderLogin();
    expect(
      await screen.findByText("auth.loginWithProvider:Keycloak"),
    ).toBeTruthy();
    expect(screen.getByText("auth.loginWithProvider:Corp")).toBeTruthy();
    expect(screen.getByLabelText("common.username")).toBeTruthy();
  });

  it("shows only the methods when password login is off", async () => {
    authApi.getPasswordLoginAllowed.mockResolvedValue({ allowed: false });
    renderLogin();
    expect(await screen.findByText("auth.loginWithExternal")).toBeTruthy();
    expect(screen.queryByLabelText("common.password")).toBeNull();
    expect(screen.getByText("auth.loginWithProvider:Corp")).toBeTruthy();
  });

  it("starts a redirect login through the generic endpoint", async () => {
    const replace = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, replace, search: "" },
    });
    methodsApi.startLoginRedirect.mockResolvedValue("https://corp/auth");
    renderLogin();
    fireEvent.click(await screen.findByText("auth.loginWithProvider:Corp"));
    await waitFor(() =>
      expect(methodsApi.startLoginRedirect).toHaveBeenCalledWith(
        "corp-sso",
        expect.objectContaining({ instanceId: "a" }),
      ),
    );
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("https://corp/auth"),
    );
  });

  it("shows an error from a redirect login that came back", async () => {
    window.history.replaceState({}, "", "/?error=access_denied");
    renderLogin();
    await screen.findByLabelText("common.username");
    expect(toastMock.error).toHaveBeenCalled();
  });

  it("runs a plugin's form UI and its second factor", async () => {
    methodsApi.getLoginMethods.mockResolvedValue([
      {
        id: "corp-form",
        pluginId: "corp",
        kind: "form",
        labelKey: "corp.form",
        instances: [],
      },
    ]);
    const disposeMethod = registerLoginMethod({
      id: "corp-form",
      pluginId: "corp",
      titleKey: "corp.form",
      component: ({ submit }: LoginMethodUIProps) => (
        <button onClick={() => void submit({ token: "abc" })}>
          corp sign in
        </button>
      ),
    });
    const disposeFactor = registerSecondFactor({
      id: "pin",
      pluginId: "corp",
      titleKey: "corp.pin",
      component: ({ verify }: SecondFactorUIProps) => (
        <button onClick={() => void verify({ pin: "1234" })}>send pin</button>
      ),
    });
    methodsApi.submitLoginMethod.mockResolvedValue({
      success: true,
      requires_totp: true,
      temp_token: "pending-1",
      second_factors: [{ id: "pin", pluginId: "corp", labelKey: "corp.pin" }],
    });
    methodsApi.verifySecondFactor.mockResolvedValue({
      success: true,
      username: "alice",
    });
    try {
      const onLogin = renderLogin();
      fireEvent.click(await screen.findByText("corp sign in"));
      await waitFor(() =>
        expect(methodsApi.submitLoginMethod).toHaveBeenCalledWith(
          "corp-form",
          expect.objectContaining({ token: "abc" }),
          undefined,
        ),
      );
      fireEvent.click(await screen.findByText("send pin"));
      await waitFor(() =>
        expect(methodsApi.verifySecondFactor).toHaveBeenCalledWith(
          "pin",
          expect.objectContaining({ pin: "1234", temp_token: "pending-1" }),
        ),
      );
      await waitFor(() =>
        expect(onLogin).toHaveBeenCalledWith("alice", "u1", false),
      );
    } finally {
      disposeMethod();
      disposeFactor();
    }
  });

  it("picks up the second factor after a redirect login", async () => {
    const dispose = registerSecondFactor({
      id: "pin",
      pluginId: "corp",
      titleKey: "corp.pin",
      component: ({ verify }: SecondFactorUIProps) => (
        <button onClick={() => void verify({ pin: "1234" })}>send pin</button>
      ),
    });
    window.history.replaceState({}, "", "/?second_factor=1&second_factors=pin");
    methodsApi.verifySecondFactor.mockResolvedValue({ success: true });
    try {
      renderLogin();
      fireEvent.click(await screen.findByText("send pin"));
      await waitFor(() =>
        expect(methodsApi.verifySecondFactor).toHaveBeenCalledWith("pin", {
          pin: "1234",
          rememberMe: false,
        }),
      );
    } finally {
      dispose();
    }
  });

  it("retries a missing second factor screen without restarting the login", async () => {
    window.history.replaceState({}, "", "/?second_factor=1&second_factors=pin");
    renderLogin();
    expect(await screen.findByText("auth.secondFactorNoUI")).toBeTruthy();
    let dispose = () => {};
    loginPlugins.startLoginPlugins.mockImplementationOnce(async () => {
      dispose = registerSecondFactor({
        id: "pin",
        pluginId: "corp",
        titleKey: "corp.pin",
        component: () => <span>recovered challenge</span>,
      });
    });
    try {
      fireEvent.click(screen.getByText("auth.retrySecondFactorUI"));
      expect(await screen.findByText("recovered challenge")).toBeTruthy();
      expect(loginPlugins.startLoginPlugins).toHaveBeenLastCalledWith({
        retryFailed: true,
      });
    } finally {
      dispose();
    }
  });

  it("offers every registered factor when the server lists none", async () => {
    const dispose = registerSecondFactor({
      id: "pin",
      pluginId: "corp",
      titleKey: "corp.pin",
      component: () => <span>pin challenge</span>,
    });
    window.history.replaceState({}, "", "/?second_factor=1");
    try {
      renderLogin();
      expect(await screen.findByText("pin challenge")).toBeTruthy();
    } finally {
      dispose();
    }
  });

  it("draws an inline method inside the password form", async () => {
    methodsApi.getLoginMethods.mockResolvedValue([
      {
        id: "quick-key",
        pluginId: "keys",
        kind: "form",
        labelKey: "keys.title",
        instances: [],
      },
    ]);
    const dispose = registerLoginMethod({
      id: "quick-key",
      pluginId: "keys",
      titleKey: "keys.title",
      placement: "inline",
      component: () => <button>quick key</button>,
    });
    try {
      renderLogin();
      const button = await screen.findByText("quick key");
      expect(button.closest("form")).toBeTruthy();
    } finally {
      dispose();
    }
  });

  it("draws a form method like LDAP from its fields", async () => {
    methodsApi.getLoginMethods.mockResolvedValue([
      {
        id: "ldap",
        pluginId: "ldap",
        kind: "form",
        labelKey: "ldap.title",
        fields: [
          { name: "username", type: "text", labelKey: "username" },
          { name: "password", type: "password", labelKey: "password" },
        ],
        instances: [{ id: "7", label: "Corp" }],
      },
    ]);
    methodsApi.submitLoginMethod.mockResolvedValue({ success: true });
    renderLogin();
    fireEvent.click(await screen.findByText("auth.loginWithProvider:Corp"));
    const inputs = document.querySelectorAll("form input");
    fireEvent.change(inputs[inputs.length - 2], { target: { value: "bob" } });
    fireEvent.change(inputs[inputs.length - 1], { target: { value: "pw" } });
    fireEvent.click(screen.getAllByText("auth.pluginLogin.signIn").at(-1)!);
    await waitFor(() =>
      expect(methodsApi.submitLoginMethod).toHaveBeenCalledWith(
        "ldap",
        expect.objectContaining({ username: "bob", password: "pw" }),
        "7",
      ),
    );
  });

  it("runs a passkey through the browser prompt", async () => {
    methodsApi.getLoginMethods.mockResolvedValue([
      {
        id: "passkey",
        pluginId: "webauthn",
        kind: "webauthn",
        labelKey: "signIn",
        placement: "inline",
        instances: [],
      },
    ]);
    methodsApi.getWebAuthnLoginOptions.mockResolvedValue({
      publicKey: { challenge: "c" },
      context: { challengeId: "x1" },
    });
    methodsApi.submitLoginMethod.mockResolvedValue({ success: true });
    renderLogin();
    fireEvent.click(await screen.findByText("webauthn:signIn"));
    await waitFor(() =>
      expect(methodsApi.submitLoginMethod).toHaveBeenCalledWith(
        "passkey",
        expect.objectContaining({
          challengeId: "x1",
          response: { id: "cred", response: {} },
        }),
        undefined,
      ),
    );
    expect(browser.runWebAuthn).toHaveBeenCalledWith("get", { challenge: "c" });
  });

  it("runs a security key second factor", async () => {
    methodsApi.challengeSecondFactor.mockResolvedValue({
      challenge: "k",
      allowCredentials: [],
    });
    methodsApi.verifySecondFactor.mockResolvedValue({ success: true });
    window.history.replaceState(
      {},
      "",
      "/?second_factor=1&second_factors=security-key",
    );
    methodsApi.getPublicSecondFactors.mockResolvedValue([
      {
        id: "security-key",
        pluginId: "webauthn",
        labelKey: "securityKey.title",
        prompt: { kind: "webauthn" },
      },
    ]);
    renderLogin();
    fireEvent.click(await screen.findByText("auth.pluginLogin.useKey"));
    await waitFor(() =>
      expect(methodsApi.verifySecondFactor).toHaveBeenCalledWith(
        "security-key",
        { response: { id: "cred", response: {} }, rememberMe: false },
      ),
    );
  });
});
