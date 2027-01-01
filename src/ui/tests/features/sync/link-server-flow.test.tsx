import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { api, login, toast } = vi.hoisted(() => ({
  api: {
    probeServer: vi.fn(),
    getLinkPreview: vi.fn(),
    completeLink: vi.fn(),
    reloginLink: vi.fn(),
  },
  login: {
    success: (_token: string | null): Promise<void> => Promise.resolve(),
  },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/features/sync/sync/api", () => api);
vi.mock("@/features/sync/sync/ElectronLoginForm", () => ({
  ElectronLoginForm: (props: {
    serverUrl: string;
    onAuthSuccess: (token: string | null) => Promise<void>;
    onChangeServer: () => void;
  }) => {
    login.success = props.onAuthSuccess;
    return <button onClick={props.onChangeServer}>{props.serverUrl}</button>;
  },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.reason ? `${key}:${options.reason}` : key,
  }),
}));

const { SurfaceScope } = await import("@/components/surface/surface-scope");
const { LinkServerDialog } =
  await import("@/features/sync/sync/LinkServerDialog");
const { forgetLastLinkTarget } =
  await import("@/features/sync/sync/last-link-target");

afterEach(() => {
  cleanup();
  forgetLastLinkTarget();
  localStorage.clear();
  vi.clearAllMocks();
});

function open(relogin?: { serverUrl: string }) {
  const onLinked = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <SurfaceScope kind="tab">
      <LinkServerDialog
        open
        onOpenChange={onOpenChange}
        onLinked={onLinked}
        relogin={relogin}
      />
    </SurfaceScope>,
  );
  return { onLinked, onOpenChange };
}

function check(url: string) {
  fireEvent.change(screen.getByPlaceholderText("https://termix.example.com"), {
    target: { value: url },
  });
  fireEvent.click(screen.getByText("sync.wizard.continue"));
}

const signInFrame = (url: string) => screen.findByRole("button", { name: url });

describe("linking a server", () => {
  it("links straight away when this device has nothing to merge", async () => {
    api.probeServer.mockResolvedValue({
      ok: true,
      serverUrl: "https://termix.lan",
      name: "Home",
    });
    api.getLinkPreview.mockResolvedValue({ hosts: 0 });
    api.completeLink.mockResolvedValue({ linked: true });
    const { onLinked, onOpenChange } = open();
    check("termix.lan");
    expect(await signInFrame("https://termix.lan")).toBeTruthy();
    await login.success("one");
    expect(api.completeLink).toHaveBeenCalledWith(
      expect.objectContaining({
        serverUrl: "https://termix.lan",
        token: "one",
        mode: "merge",
        serverName: "Home",
      }),
    );
    expect(onLinked).toHaveBeenCalledWith({ linked: true });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not ask about the settings every new app has", async () => {
    api.probeServer.mockResolvedValue({ ok: true });
    api.getLinkPreview.mockResolvedValue({ hosts: 0, userPreferences: 4 });
    api.completeLink.mockResolvedValue({ linked: true });
    const { onLinked } = open();
    check("https://termix.lan");
    await signInFrame("https://termix.lan");
    await login.success("one");
    expect(onLinked).toHaveBeenCalled();
  });

  it("asks what to do with data on this device, and shows why it failed", async () => {
    api.probeServer.mockResolvedValue({ ok: true });
    api.getLinkPreview.mockResolvedValue({ hosts: 2, snippets: 1 });
    api.completeLink.mockRejectedValueOnce({
      response: { data: { problem: "version_mismatch" } },
    });
    const { onLinked } = open();
    check("https://termix.lan");
    await signInFrame("https://termix.lan");
    await login.success("one");
    expect(await screen.findByText("sync.wizard.mergeBody")).toBeTruthy();
    expect(api.completeLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("sync.wizard.link"));
    expect(
      await screen.findByText("sync.problems.versionMismatch"),
    ).toBeTruthy();
    expect(onLinked).not.toHaveBeenCalled();
    api.completeLink.mockResolvedValueOnce({ linked: true });
    fireEvent.click(screen.getByText("sync.wizard.link"));
    await waitFor(() => expect(onLinked).toHaveBeenCalled());
  });

  it("goes back to the address from the sign in", async () => {
    api.probeServer.mockResolvedValue({ ok: true });
    open();
    check("https://termix.lan");
    fireEvent.click(await signInFrame("https://termix.lan"));
    expect(
      screen.getByPlaceholderText("https://termix.example.com"),
    ).toBeTruthy();
  });

  it.each([
    ["invalid_url", "sync.problems.invalidUrl"],
    ["tls_untrusted", "sync.problems.tlsUntrusted"],
    ["not_termix", "sync.problems.notTermix"],
    ["sync_off", "sync.problems.syncOff"],
    ["version_mismatch", "sync.problems.versionMismatch"],
    ["different_account", "sync.problems.differentAccount"],
    ["unreachable", "sync.problems.unreachableWithReason:refused"],
  ])("explains %s", async (problem, text) => {
    api.probeServer.mockResolvedValue({
      ok: false,
      problem,
      message: "refused",
    });
    open();
    check("https://termix.lan");
    expect(await screen.findByText(text)).toBeTruthy();
    expect(
      !!screen.queryByRole("switch", {
        name: "sync.proxy.allowInvalidCertificate",
      }),
    ).toBe(problem === "tls_untrusted");
  });

  it("opens the proxy settings when a proxy asks for a login", async () => {
    api.probeServer.mockResolvedValue({
      ok: false,
      problem: "basic_auth_required",
    });
    open();
    expect(screen.queryByText("sync.proxy.basicAuthTitle")).toBeNull();
    check("https://termix.lan");
    fireEvent.change(
      await screen.findByPlaceholderText("sync.proxy.username"),
      { target: { value: "me" } },
    );
    fireEvent.click(screen.getByText("sync.wizard.continue"));
    await waitFor(() =>
      expect(api.probeServer).toHaveBeenLastCalledWith(
        expect.objectContaining({
          basicAuth: expect.objectContaining({ username: "me" }),
        }),
      ),
    );
  });

  it("says the server can't be reached when the check itself fails", async () => {
    api.probeServer.mockRejectedValue(new Error("no"));
    open();
    check("https://termix.lan");
    expect(await screen.findByText("sync.problems.unreachable")).toBeTruthy();
  });
});

describe("signing in to the linked server again", () => {
  it("starts at the sign in and keeps the link", async () => {
    api.reloginLink.mockResolvedValue({ linked: true });
    const { onLinked } = open({ serverUrl: "https://linked" });
    expect(await signInFrame("https://linked")).toBeTruthy();
    await login.success(null);
    expect(api.reloginLink).not.toHaveBeenCalled();
    await login.success("one");
    expect(api.reloginLink).toHaveBeenCalledWith("one");
    expect(onLinked).toHaveBeenCalledWith({ linked: true });
  });

  it("refuses another account", async () => {
    api.reloginLink.mockRejectedValue({
      response: { data: { error: "different_account" } },
    });
    const { onLinked, onOpenChange } = open({ serverUrl: "https://linked" });
    await expect(login.success("one")).rejects.toThrow(
      "sync.problems.differentAccount",
    );
    expect(onLinked).not.toHaveBeenCalled();
    fireEvent.click(await signInFrame("https://linked"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
