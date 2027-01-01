import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  mobile: false,
  off: false,
  credentials: [] as unknown[],
  hosts: [] as unknown[],
  pages: [] as unknown[],
  copy: vi.fn(),
  copySuccess: vi.fn(),
  copyError: vi.fn(),
  health: {} as Record<string, unknown>,
}));

vi.mock("@/lib/clipboard", () => ({ copyToClipboard: m.copy }));
vi.mock("sonner", () => ({
  toast: { success: m.copySuccess, error: m.copyError },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number }) =>
      opts?.count === undefined ? key : `${key}:${opts.count}`,
  }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../shell/mock-shell")).mockShellContext(() => ({
    hosts: { list: m.hosts, reload: vi.fn() },
    tabs: { open: vi.fn() },
  })),
}));
vi.mock("@/api/credentials-api", () => ({
  getCredentials: vi.fn(async () => {
    if (m.off) throw new Error("off");
    return m.credentials;
  }),
  applyCredentialToHost: vi.fn(),
  deleteCredential: vi.fn(),
  duplicateCredential: vi.fn(),
  renameCredentialFolder: vi.fn(),
  updateCredential: vi.fn(),
  getCredentialHealth: vi.fn(async () => m.health),
  testCredentialOnHost: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));
vi.mock("@/hooks/use-action-slot", () => ({
  useActionSlot: (slot: string) =>
    slot === "credentials.pages" ? m.pages : [],
}));
vi.mock("@/components/data-view/DataSlot", () => ({ DataSlot: () => null }));
vi.mock("@/shell/ActionSlot", () => ({
  ActionSlot: () => null,
  ComponentSlot: () => null,
}));
vi.mock("@/credential/CredentialShareModal", () => ({
  CredentialShareModal: () => null,
}));
vi.mock("@/credential/change/LoginChangePage", () => ({
  LoginChangePage: (props: { credentialId?: number; changeId?: string }) => (
    <div>{`change page ${props.credentialId ?? props.changeId}`}</div>
  ),
}));
vi.mock("@/hosts/editor/use-unsaved-guard", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUnsavedGuard: () => ({ setDirty: vi.fn(), ask: async () => true }),
}));
vi.mock("@/credential/CredentialForm", () => ({
  CredentialForm: () => <div>credential form</div>,
}));

import { updateCredential } from "@/api/credentials-api";
import { CredentialsPage } from "@/credential/CredentialsPage";
import { requestManage, resetManageRequests } from "@/manage/manage-requests";
import { deployKeyCommand } from "@/credential/credential-columns";

const publicKey = "ssh-ed25519 test-public-key";

beforeEach(() => {
  // The app's Normal size; jsdom starts at 16px.
  document.documentElement.style.fontSize = "14px";
  m.pages = [];
  m.health = {};
  m.mobile = false;
  m.copy.mockReset().mockResolvedValue(true);
  m.copySuccess.mockClear();
  m.copyError.mockClear();
  m.credentials = [
    { id: 1, name: "Main Key", username: "root", authType: "key", publicKey },
    { id: 2, name: "Backup", username: "ops", authType: "password" },
  ];
  m.hosts = [
    { id: "1", credentialId: "1" },
    { id: "2", credentialId: "1" },
  ];
  localStorage.clear();
});
afterEach(() => cleanup());

describe("CredentialsPage", () => {
  it("fits a 1280 wide window, so the row menu stays on screen", async () => {
    render(<CredentialsPage />);
    const table = await screen.findByRole("table");
    // 810px is left beside the sidebar and folders; checkbox and menu take 80.
    const width = table.style.minWidth;
    expect(Number(/(\d+)px/.exec(width)![1])).toBeLessThanOrEqual(730);
  });

  it("lists credentials with kind, user and how many hosts use them", async () => {
    render(<CredentialsPage />);
    expect(await screen.findByText("Main Key")).toBeTruthy();
    expect(screen.getByText("Backup")).toBeTruthy();
    expect(screen.getByText("credentials.columnUser")).toBeTruthy();
    expect(screen.getByText("credentials.hostCount:2")).toBeTruthy();
    expect(screen.getByText("credentials.hostCount:0")).toBeTruthy();
  });

  it("shows only the name on a phone and opens a row on tap", async () => {
    m.mobile = true;
    render(<CredentialsPage />);
    fireEvent.click(await screen.findByText("Main Key"));
    expect(screen.queryByText("credentials.columnUser")).toBeNull();
    expect(await screen.findByText("credential form")).toBeTruthy();
  });

  it.each([
    ["credentials.copyPublicKey", publicKey, "hosts.publicKeyCopied"],
    [
      "credentials.copyDeployCommand",
      deployKeyCommand(publicKey),
      "credentials.deployCommandCopied",
    ],
  ])("copies the intended text from %s", async (label, text, success) => {
    render(<CredentialsPage />);
    fireEvent.contextMenu(await screen.findByText("Main Key"));
    fireEvent.click(screen.getByRole("menuitem", { name: label }));
    await waitFor(() => expect(m.copySuccess).toHaveBeenCalledWith(success));
    expect(m.copy).toHaveBeenCalledWith(text);
  });

  it("shows an error when the credential could not be copied", async () => {
    m.copy.mockResolvedValue(false);
    render(<CredentialsPage />);
    fireEvent.contextMenu(await screen.findByText("Main Key"));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "credentials.copyPublicKey" }),
    );
    await waitFor(() =>
      expect(m.copyError).toHaveBeenCalledWith("common.copyFailed"),
    );
    expect(m.copySuccess).not.toHaveBeenCalled();
  });

  it("filters to the credentials that need attention", async () => {
    m.health = { 2: { warnings: ["reused"], reusedOn: 3 } };
    render(<CredentialsPage />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "credentialChecks.needsAttentionCount:1",
      }),
    );
    expect(screen.getByText("credentialChecks.reused")).toBeTruthy();
    expect(screen.queryByText("Main Key")).toBeNull();
  });

  it("shows a warning as words that give way on a phone", async () => {
    m.mobile = true;
    m.health = { 2: { warnings: ["reused"], reusedOn: 3 } };
    render(<CredentialsPage />);
    const warning = await screen.findByText("credentialChecks.reused");
    const line = warning.closest("div");
    expect(line?.className).not.toContain("flex-wrap");
    expect(warning.closest("[data-slot=badge]")).toBeNull();
    expect(warning.parentElement?.className).toContain("truncate");
    expect(line?.textContent).not.toContain("credentials.kind.");
  });

  it("has no filter button when nothing is wrong", async () => {
    render(<CredentialsPage />);
    await screen.findByText("Main Key");
    expect(screen.queryByText(/needsAttention/)).toBeNull();
  });

  it("tests a credential against one of the person's hosts", async () => {
    render(<CredentialsPage />);
    fireEvent.contextMenu(await screen.findByText("Main Key"));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "credentialChecks.test" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "credentialChecks.testButton" }),
    );
    expect(await screen.findByText("credentialChecks.testOk")).toBeTruthy();
  });

  it("changes a login on its hosts from the row, only for the owner", async () => {
    m.credentials = [
      ...m.credentials,
      { id: 3, name: "Lent", authType: "password", isShared: true },
    ];
    render(<CredentialsPage />);
    const name = "credentials.changeOnHosts";
    fireEvent.contextMenu(await screen.findByText("Lent"));
    expect(screen.queryByRole("menuitem", { name })).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.contextMenu(screen.getByText("Backup"));
    fireEvent.click(await screen.findByRole("menuitem", { name }));
    expect(await screen.findByText("change page 2")).toBeTruthy();
  });

  it("opens a change its job asked for, also in an open tab", async () => {
    const tab = (data?: Record<string, unknown>) =>
      ({ tab: { data } }) as unknown as Parameters<typeof CredentialsPage>[0];
    const view = render(<CredentialsPage {...tab()} />);
    await screen.findByText("Main Key");
    view.rerender(<CredentialsPage {...tab({ changeId: "c9" })} />);
    expect(await screen.findByText("change page c9")).toBeTruthy();
  });

  it("opens the short form from Add credential", async () => {
    render(<CredentialsPage />);
    await screen.findByText("Main Key");
    fireEvent.click(
      screen.getByRole("button", { name: "credentials.addCredential" }),
    );
    expect(await screen.findByText("credential form")).toBeTruthy();
  });

  it("offers to load again when the list did not come", async () => {
    m.off = true;
    render(<CredentialsPage />);
    expect(await screen.findByText("credentials.loadFailed")).toBeTruthy();
    expect(screen.queryByText("credentials.noCredentialsFound")).toBeNull();
    m.off = false;
    fireEvent.click(screen.getByRole("button", { name: "common.refresh" }));
    expect(await screen.findByText("Main Key")).toBeTruthy();
  });

  it("moves once, and goes back to all when the open folder is empty", async () => {
    const [first, second] = m.credentials as object[];
    m.credentials = [{ ...first, folder: "Lab" }, second];
    vi.mocked(updateCredential).mockClear();
    vi.mocked(updateCredential).mockImplementation(async () => {
      m.credentials = [first, second];
      return {};
    });
    render(<CredentialsPage />);
    const places = await screen.findByRole("group", {
      name: "hostsPage.folder",
    });
    fireEvent.click(within(places).getByText("Lab"));
    expect(screen.queryByText("Backup")).toBeNull();
    fireEvent.contextMenu(screen.getByText("Main Key"));
    fireEvent.click(screen.getByRole("menuitem", { name: "hostsPage.move" }));
    const box = screen.getByLabelText("credentials.moveCount:1");
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(screen.queryByLabelText("credentials.moveCount:1")).toBeNull();
    expect(await screen.findByText("Backup")).toBeTruthy();
    expect(updateCredential).toHaveBeenCalledTimes(1);
    expect(updateCredential).toHaveBeenCalledWith(1, { folder: "" });
  });

  it("opens an asked for credential over a change page", async () => {
    render(<CredentialsPage />);
    fireEvent.contextMenu(await screen.findByText("Backup"));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "credentials.changeOnHosts" }),
    );
    await screen.findByText("change page 2");
    act(() => requestManage({ kind: "credential", credentialId: "1" }));
    expect(await screen.findByText("credential form")).toBeTruthy();
  });
});

describe("CredentialsPage sub pages", () => {
  afterEach(() => {
    cleanup();
    resetManageRequests();
  });

  const page = {
    actionId: "vault.profiles",
    titleKey: "Certificate profiles",
    kind: "component",
    component: ({ onBack }: { onBack: () => void }) => (
      <button onClick={onBack}>profiles page</button>
    ),
  };

  it("opens a page from the More menu and goes back", async () => {
    m.pages = [page];
    render(<CredentialsPage />);
    fireEvent.pointerDown(
      await screen.findByRole("button", { name: "credentials.more" }),
      {
        button: 0,
        ctrlKey: false,
      },
    );
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual([
      "credentials.knownHosts",
      "Certificate profiles",
      "hostsPage.trash",
    ]);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Certificate profiles" }),
    );
    fireEvent.click(screen.getByText("profiles page"));
    expect(screen.queryByText("profiles page")).toBeNull();
    expect(await screen.findByText("Main Key")).toBeTruthy();
  });

  it("opens the page another screen asked for", async () => {
    m.pages = [page];
    requestManage({ kind: "credential-page", pageId: "vault.profiles" });
    render(<CredentialsPage />);
    expect(await screen.findByText("profiles page")).toBeTruthy();
  });
});
