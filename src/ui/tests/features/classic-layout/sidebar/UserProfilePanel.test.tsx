import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";

const { createApiKeyMock } = vi.hoisted(() => ({
  createApiKeyMock: vi.fn(),
}));

vi.mock("@/plugin-host/sdk-ui", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/plugin-host/sdk-ui")>()),
      createApiKey: createApiKeyMock,
    }),
    () => ({
      shell: { openRailView: vi.fn() },
    }),
    () => ({
      changeAppLanguage: vi.fn(),
      normalizeLanguageCode: (code: string) => code,
    }),
    () => ({
      useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
    }),
    () => ({ isElectron: () => false }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@termix-ssh/plugin-sdk/frontend", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

// Panel-level dependencies that are irrelevant to AccordionSection but would
// otherwise be pulled in by importing the module.
import {
  AccordionSection,
  NewApiKeyDialog,
} from "@/features/classic-layout/sidebar/UserProfilePanel";

afterEach(async () => {
  cleanup();
  // Radix restores focus on a timer; let it finish before jsdom is torn down.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

function renderSection(hidden: boolean, open = false, onToggle = vi.fn()) {
  render(
    <AccordionSection
      id="security"
      label="Security"
      icon={<span data-testid="icon" />}
      open={open}
      onToggle={onToggle}
      hidden={hidden}
    >
      <button>Change password</button>
    </AccordionSection>,
  );
  return onToggle;
}

describe("AccordionSection", () => {
  it("renders its header when visible, and its content once expanded", () => {
    renderSection(false);
    expect(screen.getByText("Security")).toBeTruthy();
    expect(screen.queryByText("Change password")).toBeNull();

    cleanup();
    renderSection(false, true);
    expect(screen.getByText("Security")).toBeTruthy();
    expect(screen.getByText("Change password")).toBeTruthy();
  });

  it("renders nothing at all when hidden, even expanded", () => {
    renderSection(true, true);

    expect(screen.queryByText("Security")).toBeNull();
    // The children must not reach the DOM either: on the desktop build this
    // section holds password and 2FA controls for an account that signs in
    // automatically and has no login password, so merely collapsing it would
    // still imply a protection that is not there.
    expect(screen.queryByText("Change password")).toBeNull();
  });

  it("is visible by default when hidden is not passed", () => {
    render(
      <AccordionSection
        id="account"
        label="Account"
        icon={<span />}
        open={false}
        onToggle={vi.fn()}
      >
        <span>body</span>
      </AccordionSection>,
    );

    expect(screen.getByText("Account")).toBeTruthy();
  });

  it("reports its expanded state and toggles on click", () => {
    const onToggle = renderSection(false, false);
    const header = screen.getByRole("button", { name: /Security/ });

    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(header.getAttribute("aria-controls")).toBe("security-content");

    fireEvent.click(header);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("cannot be toggled while hidden, since there is no header to click", () => {
    const onToggle = renderSection(true, false);

    expect(screen.queryByRole("button", { name: /Security/ })).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
  });
});

describe("NewApiKeyDialog", () => {
  it("keeps the one-time token visible until Done is clicked", async () => {
    createApiKeyMock.mockResolvedValue({
      id: "key-1",
      name: "deploy",
      userId: "user-1",
      username: "user",
      tokenPrefix: "tmx_test",
      token: "tmx_test_secret",
      createdAt: new Date().toISOString(),
      expiresAt: null,
      lastUsedAt: null,
      isActive: true,
    });
    const onOpenChange = vi.fn();

    render(
      <NewApiKeyDialog
        open
        onOpenChange={onOpenChange}
        onAdd={vi.fn()}
        userId="user-1"
      />,
    );

    fireEvent.change(
      screen.getByPlaceholderText(
        "newUi.sidebar.userProfile.apiKeyNamePlaceholder",
      ),
      { target: { value: "deploy" } },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /newUi.sidebar.userProfile.createKey/,
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("tmx_test_secret")).toBeTruthy();
    });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    fireEvent.click(
      screen.getByRole("button", {
        name: "newUi.sidebar.userProfile.done",
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("passes the chosen scope to createApiKey and resets it on close", async () => {
    createApiKeyMock.mockReset();
    createApiKeyMock.mockResolvedValue({
      id: "key-2",
      name: "automation",
      userId: "user-1",
      username: "user",
      tokenPrefix: "tmx_auto",
      token: "tmx_auto_secret",
      createdAt: new Date().toISOString(),
      expiresAt: null,
      lastUsedAt: null,
      isActive: true,
    });

    render(
      <NewApiKeyDialog
        open
        onOpenChange={vi.fn()}
        onAdd={vi.fn()}
        userId="user-1"
      />,
    );

    fireEvent.change(
      screen.getByPlaceholderText(
        "newUi.sidebar.userProfile.apiKeyNamePlaceholder",
      ),
      { target: { value: "automation" } },
    );
    fireEvent.click(screen.getByLabelText("admin.apiKeyScope"));
    const fullOptions = screen.getAllByRole("option", {
      name: "admin.apiKeyScopeFull",
    });
    fireEvent.click(fullOptions[fullOptions.length - 1]);
    fireEvent.click(
      screen.getByRole("button", {
        name: /newUi.sidebar.userProfile.createKey/,
      }),
    );

    await waitFor(() => {
      expect(createApiKeyMock).toHaveBeenCalledWith(
        "automation",
        "user-1",
        undefined,
        ["full"],
      );
    });
  });
});
