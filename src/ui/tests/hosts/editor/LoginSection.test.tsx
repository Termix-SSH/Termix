import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { LoginSection } from "@/hosts/editor/sections/LoginSection";
import { createHostEditorForm } from "@/hosts/editor/host-form-data";
import type { HostFormState } from "@/hosts/editor/use-host-form";
import type { CredentialOption } from "@/hosts/editor/quick-created-credential";
import type { Host } from "@/types/ui-types";

const translation = vi.hoisted(() => ({
  t: (key: string) => key,
  i18n: { language: "en" },
}));
const api = vi.hoisted(() => ({
  adminCreateUserCredential: vi.fn(),
  adminGetHostPassword: vi.fn(),
  createCredential: vi.fn(),
  getHostPassword: vi.fn(),
  getUserInfo: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const auth = vi.hoisted(() => ({
  editors: [] as {
    id: string;
    titleKey?: string;
    hintKey?: string;
    component?: (props: {
      form: unknown;
      setField: (key: string, value: unknown) => void;
    }) => unknown;
  }[],
  providers: [] as Record<string, unknown>[],
  loaded: true,
}));
const defaultsEditor = vi.hoisted(() => ({ on: false }));

vi.mock("react-i18next", () => ({ useTranslation: () => translation }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/api/admin-user-data-api", () => api);
vi.mock("@/api/credentials-api", () => api);
vi.mock("@/api/auth-api", () => api);
vi.mock("@/registry/auth-registry", () => ({
  useSshAuthEditors: () => auth.editors,
}));
vi.mock("@/hooks/useSshAuthProviders", () => ({
  useSshAuthProviders: () => ({
    providers: auth.providers,
    loaded: auth.loaded,
    find: (type: string | null | undefined) =>
      auth.providers.find((option) => option.type === type),
  }),
}));
vi.mock("@/components/host-default-badge", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  HostOnly: ({ children }: { children: React.ReactNode }) =>
    defaultsEditor.on ? null : <>{children}</>,
}));
const slots = vi.hoisted(() => ({
  secretManager: false,
  props: {} as Record<string, unknown>,
}));
vi.mock("@/plugin-host/component-registry", () => ({
  usePluginComponent: () => (slots.secretManager ? () => null : undefined),
  PluginComponent: (props: Record<string, unknown>) => {
    slots.props = props;
    return <div data-testid={props.id as string} />;
  },
}));
vi.mock("@/hosts/SshAuthProviderFields", () => ({
  SshAuthProviderFields: (props: { pluginId: string; hostId?: number }) => (
    <div data-testid="provider-fields">
      {props.pluginId}:{String(props.hostId)}
    </div>
  ),
}));
vi.mock("@/components/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="other-methods">{children}</div>
  ),
  DropdownMenuItem: (props: {
    children: React.ReactNode;
    onSelect: () => void;
  }) => <button onClick={props.onSelect}>{props.children}</button>,
}));
vi.mock("@/hosts/editor/fields", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Choice: (props: {
    label: string;
    value: string;
    disabled?: boolean;
    onChange: (value: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled}
      onChange={(event) => props.onChange(event.target.value)}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

type Form = ReturnType<typeof createHostEditorForm>;

function provider(type: string, extra: Record<string, unknown> = {}) {
  return {
    type,
    labelKey: `label.${type}`,
    pluginId: "core",
    fields: [],
    available: true,
    ...extra,
  };
}

const core = () =>
  ["password", "key", "credential", "agent", "none"].map((type) =>
    provider(type),
  );

let latest: Form;
const setFieldSpy = vi.fn();
const setDirty = vi.fn();

function Harness({
  initial,
  extra = {},
  host = null,
  credentials = [],
  adminTargetUserId,
  onEditCredential,
  compact,
}: {
  initial: Partial<Form>;
  extra?: Record<string, unknown>;
  host?: Record<string, unknown> | null;
  credentials?: CredentialOption[];
  adminTargetUserId?: string;
  onEditCredential?: (id: string) => void;
  compact?: boolean;
}) {
  const [form, setForm] = useState<Form>({
    ...createHostEditorForm(null),
    ...initial,
  });
  latest = form;
  const state = {
    form,
    setForm,
    setField: (key: string, value: unknown) => {
      setFieldSpy(key, value);
      setForm((before) => ({ ...before, [key]: value }));
    },
    setDirty,
    defaultsMode: false,
    lockLogin: false,
    isShared: false,
    defaults: { level: "user" },
    ...extra,
  } as unknown as HostFormState;
  return (
    <LoginSection
      state={state}
      host={host as unknown as Host | null}
      credentials={credentials}
      adminTargetUserId={adminTargetUserId}
      onEditCredential={onEditCredential}
      compact={compact}
    />
  );
}

beforeEach(() => {
  auth.editors = [];
  auth.providers = core();
  auth.loaded = true;
  defaultsEditor.on = false;
  api.getUserInfo.mockResolvedValue({ is_external: false });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LoginSection", () => {
  it("shows only a note for a shared host", () => {
    const { rerender } = render(
      <Harness initial={{}} extra={{ isShared: true }} />,
    );
    expect(screen.getByText("hosts.sharing.ownerAuthPrivate")).toBeTruthy();
    rerender(
      <Harness
        initial={{}}
        extra={{ isShared: true }}
        host={{ id: 1, shareSshAuth: true }}
      />,
    );
    expect(screen.getByText("hosts.sharing.ownerAuthShared")).toBeTruthy();
  });

  it("switches between core and plugin methods", async () => {
    auth.providers = [
      ...core(),
      provider("totp", { pluginId: "otp", editorTitleKey: "editor.totp" }),
      provider("plain", { labelKey: undefined }),
      provider("off", { available: false }),
    ];
    auth.editors = [{ id: "totp", titleKey: "editor.totp" }];
    render(<Harness initial={{ authType: "password" }} />);
    await act(async () => {});
    const radios = screen.getAllByRole("radio");
    expect(radios.map((radio) => radio.textContent)).toEqual([
      "label.password",
      "label.key",
      "label.credential",
    ]);
    expect(screen.getByTestId("other-methods").textContent).toBe(
      "label.agentlabel.noneeditor.totpplain",
    );
    fireEvent.click(screen.getByText("editor.totp"));
    expect(latest.authType).toBe("totp");
    expect(
      screen.getAllByRole("radio").map((radio) => radio.textContent),
    ).toContain("editor.totp");
    fireEvent.click(screen.getByText("label.key"));
    expect(latest.authType).toBe("key");
  });

  it("says when a method's plugin is missing or the method is unknown", async () => {
    auth.providers = [
      ...core(),
      provider("sso", {
        available: false,
        missingPlugin: { id: "sso", name: "SSO" },
      }),
    ];
    const { unmount } = render(<Harness initial={{ authType: "sso" }} />);
    await act(async () => {});
    expect(screen.getByText("hosts.authTypeNeedsPlugin")).toBeTruthy();
    unmount();
    render(<Harness initial={{ authType: "mystery" }} />);
    await act(async () => {});
    expect(screen.getByText("hosts.authTypeUnknown")).toBeTruthy();
  });

  it("hides the logins a default cannot hold", async () => {
    render(
      <Harness
        initial={{ authType: "agent" }}
        extra={{ defaultsMode: true, defaults: { level: "admin" } }}
      />,
    );
    await act(async () => {});
    expect(
      screen.getAllByRole("radio").map((radio) => radio.textContent),
    ).toEqual(["label.agent"]);
    expect(screen.getByTestId("other-methods").textContent).toBe("label.none");
  });

  it("locks the method buttons when the login is locked", async () => {
    render(<Harness initial={{}} extra={{ lockLogin: true }} />);
    await act(async () => {});
    expect(screen.getAllByText("hosts.sharing.ownerOnlyControl").length).toBe(
      1,
    );
    for (const radio of screen.getAllByRole("radio")) {
      expect((radio as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("edits the password", async () => {
    render(
      <Harness
        initial={{ authType: "password", password: "existing_password" }}
      />,
    );
    await act(async () => {});
    const password = document.getElementById(
      (screen.getByText("hosts.password").closest("label") as HTMLLabelElement)
        .htmlFor,
    ) as HTMLInputElement;
    expect(password.placeholder).toBe("hosts.passwordSaved");
    expect(password.value).toBe("");
    fireEvent.change(password, { target: { value: "hunter2" } });
    expect(latest.password).toBe("hunter2");
    // With no secret manager feature there is no such choice.
    expect(
      screen.queryByRole("radio", { name: "hostEditor.secretManager" }),
    ).toBeNull();

    fireEvent.change(screen.getByPlaceholderText("root"), {
      target: { value: "admin" },
    });
    expect(latest.username).toBe("admin");
  });

  it("edits a key, loads one from a file and clears it", async () => {
    const { container } = render(
      <Harness initial={{ authType: "key", key: "existing_key" }} />,
    );
    await act(async () => {});
    expect(screen.getByText(/hosts.keyReplaceNotice/)).toBeTruthy();
    const area = screen.getByPlaceholderText(
      "-----BEGIN OPENSSH PRIVATE KEY-----",
    ) as HTMLTextAreaElement;
    expect(area.value).toBe("");
    fireEvent.click(screen.getByText("hosts.replaceKey"));
    expect(latest.key).toBe("");
    fireEvent.change(area, { target: { value: "PRIVATE" } });
    expect(latest.key).toBe("PRIVATE");
    fireEvent.click(screen.getByText("hosts.clearKey"));
    expect(latest.key).toBe("");

    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [] } });
    });
    expect(latest.key).toBe("");
    const file = new File(["FROM FILE"], "id_ed25519");
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    await waitFor(() => expect(latest.key).toBe("FROM FILE"));

    fireEvent.change(screen.getByPlaceholderText("hosts.optional"), {
      target: { value: "phrase" },
    });
    expect(latest.keyPassword).toBe("phrase");
    const extraPassword = document.getElementById(
      (
        screen
          .getByText("hostEditor.passwordOptional")
          .closest("label") as HTMLLabelElement
      ).htmlFor,
    ) as HTMLInputElement;
    fireEvent.change(extraPassword, { target: { value: "pw" } });
    expect(latest.password).toBe("pw");
    const keyType = screen.getByLabelText(
      "hosts.keyTypeLabel",
    ) as HTMLSelectElement;
    expect(
      Array.from(keyType.options).map((option) => option.textContent),
    ).toContain("Ed25519");
    expect(keyType.options[0].textContent).toBe("hosts.keyTypeAuto");
    fireEvent.change(keyType, { target: { value: "ssh-ed25519" } });
    expect(latest.keyType).toBe("ssh-ed25519");
  });

  it("keeps the add host form short", async () => {
    render(<Harness initial={{ authType: "key", key: "x" }} compact />);
    await act(async () => {});
    expect(screen.queryByLabelText("hosts.keyTypeLabel")).toBeNull();
    expect(screen.queryByText("hosts.shareSshAuthLabel")).toBeNull();
    expect(screen.queryByText("hosts.createCredentialFromHostBtn")).toBeNull();
  });

  it("picks a stored credential and its username", async () => {
    const onEdit = vi.fn();
    const credentials = [
      { id: "1", name: "Ops", username: "ops" },
      { id: "2", name: "Bare", username: "" },
    ];
    render(
      <Harness
        initial={{ authType: "credential", username: "", credentialId: "" }}
        credentials={credentials}
        onEditCredential={onEdit}
      />,
    );
    await act(async () => {});
    const choice = screen.getByLabelText(
      "hosts.storedCredential",
    ) as HTMLSelectElement;
    expect(
      Array.from(choice.options).map((option) => option.textContent),
    ).toEqual(["hosts.selectACredential", "Ops (ops)", "Bare"]);
    expect(screen.queryByLabelText("hosts.editCredentialAction")).toBeNull();

    fireEvent.change(choice, { target: { value: "1" } });
    expect(latest.credentialId).toBe("1");
    expect(latest.username).toBe("ops");
    expect(
      (screen.getByPlaceholderText("root") as HTMLInputElement).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByLabelText("hosts.editCredentialAction"));
    expect(onEdit).toHaveBeenCalledWith("1");

    fireEvent.click(screen.getByLabelText("hosts.overrideCredentialUsername"));
    expect(latest.overrideCredentialUsername).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("root"), {
      target: { value: "me" },
    });
    fireEvent.change(choice, { target: { value: "2" } });
    expect(latest.username).toBe("me");
    fireEvent.change(choice, { target: { value: "1" } });
    fireEvent.click(screen.getByLabelText("hosts.overrideCredentialUsername"));
    expect(latest.overrideCredentialUsername).toBe(false);
    expect(latest.username).toBe("ops");

    fireEvent.change(choice, { target: { value: "2" } });
    expect(latest.username).toBe("ops");

    const credPassword = document.getElementById(
      (
        screen
          .getByText("hostEditor.passwordOptional")
          .closest("label") as HTMLLabelElement
      ).htmlFor,
    ) as HTMLInputElement;
    fireEvent.change(credPassword, { target: { value: "cp" } });
    expect(latest.password).toBe("cp");
  });

  it("shows plugin provider fields or the plugin's own editor", async () => {
    auth.providers = [
      ...core(),
      provider("vault", { pluginId: "vault", fields: [{ key: "path" }] }),
      provider("totp", { pluginId: "otp", fields: [{ key: "x" }] }),
    ];
    const { unmount } = render(
      <Harness initial={{ authType: "vault" }} host={{ id: 7 }} />,
    );
    await act(async () => {});
    expect(screen.getByTestId("provider-fields").textContent).toBe("vault:7");
    unmount();

    render(<Harness initial={{ authType: "vault" }} />);
    await act(async () => {});
    expect(screen.getByTestId("provider-fields").textContent).toBe(
      "vault:undefined",
    );
    cleanup();

    auth.editors = [
      {
        id: "totp",
        titleKey: "editor.totp",
        hintKey: "editor.totpHint",
        component: ({ setField }) => (
          <button onClick={() => setField("username", "from-editor")}>
            plugin-editor
          </button>
        ),
      },
    ];
    render(<Harness initial={{ authType: "totp" }} />);
    await act(async () => {});
    expect(screen.queryByTestId("provider-fields")).toBeNull();
    expect(screen.getByText("editor.totpHint")).toBeTruthy();
    fireEvent.click(screen.getByText("plugin-editor"));
    expect(latest.username).toBe("from-editor");
  });

  it("edits the agent socket and identity", async () => {
    render(<Harness initial={{ authType: "agent" }} />);
    await act(async () => {});
    fireEvent.change(
      screen.getByPlaceholderText("hosts.agentSocketPathPlaceholder"),
      { target: { value: "/run/agent.sock" } },
    );
    fireEvent.change(
      screen.getByPlaceholderText("hosts.agentIdentityPlaceholder"),
      { target: { value: "id_ed25519" } },
    );
    expect(latest.agentSocketPath).toBe("/run/agent.sock");
    expect(latest.agentIdentity).toBe("id_ed25519");
  });

  it("says when the username comes from the login provider", async () => {
    api.getUserInfo.mockResolvedValue({ is_external: true });
    render(<Harness initial={{}} />);
    expect(await screen.findByText("hosts.externalUsernameHint")).toBeTruthy();
  });

  it("ignores a failed user lookup", async () => {
    api.getUserInfo.mockRejectedValue(new Error("offline"));
    render(<Harness initial={{}} />);
    await act(async () => {});
    expect(screen.queryByText("hosts.externalUsernameHint")).toBeNull();
  });

  it("edits the login extras", async () => {
    render(
      <Harness
        initial={{ authType: "none", sudoPassword: "existing_sudo_password" }}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByLabelText("hosts.shareSshAuthLabel"));
    expect(latest.shareSshAuth).toBe(true);
    fireEvent.click(
      screen.getByLabelText("hosts.forceKeyboardInteractiveLabel"),
    );
    expect(latest.forceKeyboardInteractive).toBe(true);
    const sudo = screen.getByPlaceholderText(
      "hosts.sudoPasswordSaved",
    ) as HTMLInputElement;
    fireEvent.change(sudo, { target: { value: "root!" } });
    expect(latest.sudoPassword).toBe("root!");
  });

  it("hides host only parts in the defaults editor", async () => {
    defaultsEditor.on = true;
    render(<Harness initial={{ authType: "none" }} />);
    await act(async () => {});
    expect(screen.queryByText("hosts.shareSshAuthLabel")).toBeNull();
    expect(screen.queryByText("hosts.sudoPasswordLabel")).toBeNull();
  });

  describe("make a credential from the host login", () => {
    it("saves a typed password as a credential", async () => {
      const changed = vi.fn();
      window.addEventListener("termix:credentials-changed", changed);
      api.createCredential.mockResolvedValue({
        id: 9,
        name: "web",
        username: "root",
      });
      render(
        <Harness
          initial={{ authType: "password", password: "pw", name: "web" }}
        />,
      );
      await act(async () => {});
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      const name = screen.getByPlaceholderText(
        "placeholders.credentialName",
      ) as HTMLInputElement;
      expect(name.value).toBe("web");
      fireEvent.keyDown(name, { key: "a" });
      expect(api.createCredential).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.keyDown(name, { key: "Enter" });
      });
      expect(api.createCredential).toHaveBeenCalledWith({
        name: "web",
        username: "root",
        folder: null,
        authType: "password",
        password: "pw",
      });
      expect(setDirty).toHaveBeenCalledWith(true);
      expect(latest.authType).toBe("credential");
      expect(latest.credentialId).toBe("9");
      expect(toast.success).toHaveBeenCalledWith("hosts.credentialCreated");
      expect(changed).toHaveBeenCalled();
      window.removeEventListener("termix:credentials-changed", changed);
      expect(
        screen.queryByPlaceholderText("placeholders.credentialName"),
      ).toBeNull();
      const choice = screen.getByLabelText(
        "hosts.storedCredential",
      ) as HTMLSelectElement;
      expect(choice.value).toBe("9");
      expect(choice.textContent).toContain("web (root)");
    });

    it("saves one credential when Enter is pressed twice", async () => {
      api.createCredential.mockClear();
      api.createCredential.mockReturnValue(new Promise(() => {}));
      render(
        <Harness
          initial={{ authType: "password", password: "pw", name: "web" }}
        />,
      );
      await act(async () => {});
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      const name = screen.getByPlaceholderText("placeholders.credentialName");
      await act(async () => {
        fireEvent.keyDown(name, { key: "Enter" });
        fireEvent.keyDown(name, { key: "Enter" });
      });
      expect(api.createCredential).toHaveBeenCalledTimes(1);
    });

    it("asks for a name first", async () => {
      render(
        <Harness
          initial={{
            authType: "password",
            password: "pw",
            name: "",
            username: "",
          }}
        />,
      );
      await act(async () => {});
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      await act(async () => {
        fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
      });
      expect(toast.error).toHaveBeenCalledWith("hosts.credentialNameRequired");
      expect(api.createCredential).not.toHaveBeenCalled();
      fireEvent.change(
        screen.getByPlaceholderText("placeholders.credentialName"),
        { target: { value: "   " } },
      );
      await act(async () => {
        fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
      });
      expect(toast.error).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByText("hosts.cancelBtn"));
      expect(
        screen.queryByPlaceholderText("placeholders.credentialName"),
      ).toBeNull();
    });

    it("reads a saved password from the server", async () => {
      api.getHostPassword.mockResolvedValue("saved-pw");
      api.createCredential.mockResolvedValue({ id: "c1", name: "box" });
      render(
        <Harness
          initial={{
            authType: "password",
            password: "existing_password",
            name: "box",
            folder: "Prod",
          }}
          host={{ id: 4, hasPassword: true }}
        />,
      );
      await act(async () => {});
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      await act(async () => {
        fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
      });
      expect(api.getHostPassword).toHaveBeenCalledWith(4, "password");
      expect(api.createCredential).toHaveBeenCalledWith(
        expect.objectContaining({ password: "saved-pw", folder: "Prod" }),
      );
    });

    it("sends no password when none is saved", async () => {
      api.createCredential.mockResolvedValue({ id: "c1", name: "box" });
      render(
        <Harness
          initial={{
            authType: "password",
            password: "existing_password",
            name: "box",
          }}
          host={{ id: 4, hasPassword: false, hasKey: false }}
        />,
      );
      await act(async () => {});
      expect(
        screen.getByText("hosts.createCredentialFromHostBtn"),
      ).toBeTruthy();
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      await act(async () => {
        fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
      });
      expect(api.createCredential).toHaveBeenCalledWith(
        expect.objectContaining({ password: null }),
      );
    });

    it("saves a typed key with its passphrase and password", async () => {
      api.createCredential.mockResolvedValue({ id: 3, name: "k" });
      render(
        <Harness
          initial={{
            authType: "key",
            key: "KEY",
            keyPassword: "phrase",
            password: "pw",
            name: "k",
          }}
        />,
      );
      await act(async () => {});
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      await act(async () => {
        fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
      });
      expect(api.createCredential).toHaveBeenCalledWith(
        expect.objectContaining({
          authType: "key",
          key: "KEY",
          keyPassword: "phrase",
          password: "pw",
        }),
      );
    });

    it("reads a saved key for another user as an admin", async () => {
      api.adminGetHostPassword.mockImplementation(
        async (_user: string, _host: number, field: string) => `saved-${field}`,
      );
      api.adminCreateUserCredential.mockResolvedValue({ id: 5, name: "k" });
      const changed = vi.fn();
      window.addEventListener("termix:credentials-changed", changed);
      render(
        <Harness
          initial={{
            authType: "key",
            key: "existing_key",
            keyPassword: "existing_key_password",
            password: "existing_password",
            name: "k",
          }}
          host={{ id: 8, hasKey: true, hasKeyPassword: true }}
          adminTargetUserId="u2"
        />,
      );
      await act(async () => {});
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      await act(async () => {
        fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
      });
      expect(api.adminGetHostPassword).toHaveBeenCalledWith("u2", 8, "key");
      expect(api.adminGetHostPassword).toHaveBeenCalledWith(
        "u2",
        8,
        "keyPassword",
      );
      expect(api.adminCreateUserCredential).toHaveBeenCalledWith(
        "u2",
        expect.objectContaining({
          key: "saved-key",
          keyPassword: "saved-keyPassword",
          password: null,
        }),
      );
      expect(changed).not.toHaveBeenCalled();
      window.removeEventListener("termix:credentials-changed", changed);
    });

    it("sends no key parts the host does not have", async () => {
      api.createCredential.mockResolvedValue({ id: 6, name: "k" });
      render(
        <Harness
          initial={{
            authType: "key",
            key: "existing_key",
            keyPassword: "existing_key_password",
            name: "k",
          }}
          host={{ id: 8, hasKey: true, hasKeyPassword: false }}
        />,
      );
      await act(async () => {});
      api.getHostPassword.mockResolvedValue("k-saved");
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      await act(async () => {
        fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
      });
      expect(api.createCredential).toHaveBeenCalledWith(
        expect.objectContaining({ key: "k-saved", keyPassword: null }),
      );
    });

    it("shows why saving failed", async () => {
      api.createCredential.mockRejectedValueOnce(new Error("name taken"));
      api.createCredential.mockRejectedValueOnce("odd");
      api.createCredential.mockResolvedValueOnce({ nope: true });
      render(
        <Harness
          initial={{ authType: "password", password: "pw", name: "n" }}
        />,
      );
      await act(async () => {});
      fireEvent.click(screen.getByText("hosts.createCredentialFromHostBtn"));
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          fireEvent.click(screen.getByText("hosts.addCredentialBtn"));
        });
      }
      expect(toast.error.mock.calls.map((call) => call[0])).toEqual([
        "name taken",
        "hosts.failedToSaveCredential",
        "hosts.failedToSaveCredential",
      ]);
      expect(setDirty).not.toHaveBeenCalled();
    });

    it("is not offered without a secret or for defaults", async () => {
      const { unmount } = render(
        <Harness initial={{ authType: "key", key: "existing_key" }} />,
      );
      await act(async () => {});
      expect(
        screen.queryByText("hosts.createCredentialFromHostBtn"),
      ).toBeNull();
      unmount();
      render(
        <Harness
          initial={{ authType: "password", password: "pw" }}
          extra={{ defaultsMode: true }}
        />,
      );
      await act(async () => {});
      expect(
        screen.queryByText("hosts.createCredentialFromHostBtn"),
      ).toBeNull();
    });
  });
});

describe("LoginSection secret manager choice", () => {
  const manager = () =>
    screen.getByRole("radio", { name: "hostEditor.secretManager" });
  const checked = (element: HTMLElement) =>
    element.getAttribute("aria-checked") === "true";
  const call = <T,>(name: string) => slots.props[name] as (value: T) => void;

  beforeEach(() => {
    slots.secretManager = true;
    slots.props = {};
    auth.providers = core();
    api.getUserInfo.mockResolvedValue({ is_external: false });
  });
  afterEach(() => {
    slots.secretManager = false;
    cleanup();
  });

  it("opens a host with a reference in the choice", async () => {
    render(
      <Harness
        initial={{
          authType: "password",
          password: "vault://secret/app#password",
        }}
      />,
    );
    await act(async () => {});
    expect(checked(manager())).toBe(true);
    expect(checked(screen.getByRole("radio", { name: "label.password" }))).toBe(
      false,
    );
    expect(slots.props.password).toBe("vault://secret/app#password");
    expect(screen.queryByText("hosts.password")).toBeNull();
  });

  it("opens a key reference as a key", async () => {
    render(
      <Harness initial={{ authType: "key", key: "op://vault/item/key" }} />,
    );
    await act(async () => {});
    expect(checked(manager())).toBe(true);
    expect(slots.props.use).toBe("key");
    expect(slots.props.privateKey).toBe("op://vault/item/key");
  });

  it("saves password or key with the reference in its own field", async () => {
    render(
      <Harness
        initial={{ authType: "agent", password: "existing_password" }}
      />,
    );
    await act(async () => {});
    fireEvent.click(manager());
    expect(latest.authType).toBe("password");
    // A saved password is not a reference, so the box starts empty.
    expect(slots.props.password).toBe("");
    expect(slots.props.passwordSaved).toBe(true);
    act(() => call<string>("onPassword")("bw://item/password"));
    act(() => call<string>("onUsername")("bw://item/username"));
    expect(latest.password).toBe("bw://item/password");
    expect(latest.username).toBe("bw://item/username");

    act(() => call<string>("onUse")("key"));
    act(() => call<string>("onPrivateKey")("bws://id"));
    act(() => call<string>("onPassphrase")("bws://other"));
    expect(latest.authType).toBe("key");
    expect(latest.key).toBe("bws://id");
    expect(latest.keyPassword).toBe("bws://other");

    fireEvent.click(screen.getByRole("radio", { name: "label.key" }));
    expect(checked(manager())).toBe(false);
  });

  it("stays a plain password while a reference is typed by hand", async () => {
    render(<Harness initial={{ authType: "password", password: "" }} />);
    await act(async () => {});
    const password = document.getElementById(
      (screen.getByText("hosts.password").closest("label") as HTMLLabelElement)
        .htmlFor,
    ) as HTMLInputElement;
    fireEvent.change(password, { target: { value: "op://v/i/f" } });
    expect(checked(manager())).toBe(false);
  });
});
