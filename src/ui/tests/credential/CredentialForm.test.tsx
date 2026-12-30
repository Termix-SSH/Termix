import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createCredential: vi.fn(async (data: unknown) => ({
    id: 5,
    ...(data as object),
  })),
  updateCredential: vi.fn(async () => ({ id: 1 })),
  duplicateCredential: vi.fn(async () => ({ id: 9 })),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number }) =>
      opts?.count === undefined ? key : `${key}:${opts.count}`,
  }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/api/credentials-api", () => ({
  ...api,
  derivePublicKey: vi.fn(),
  generateSshKey: vi.fn(),
  getCredentialDetails: vi.fn(),
}));
vi.mock("@/api/admin-user-data-api", () => ({
  adminCreateUserCredential: vi.fn(),
  adminUpdateUserCredential: vi.fn(),
}));
const slot = vi.hoisted(() => ({
  ready: false,
  props: {} as Record<string, unknown>,
}));
vi.mock("@/plugin-host/component-registry", () => ({
  PluginComponent: (props: Record<string, unknown>) => {
    if (props.id === "credentials.secretManager") slot.props = props;
    return null;
  },
  usePluginComponent: () => (slot.ready ? () => null : undefined),
}));
vi.mock("@/hosts/use-host-policy", () => ({
  useHostPolicy: () => ({}),
}));
vi.mock("@/hosts/FolderPathPicker", () => ({
  FolderPathPicker: () => null,
}));
vi.mock("@/credential/DeployKeyRow", () => ({
  DeployKeyRow: () => <div>deploy row</div>,
}));
vi.mock("@/lib/electron", () => ({ isElectron: () => false }));

import { CredentialForm } from "@/credential/CredentialForm";
import type { Credential, Host } from "@/types/ui-types";

const saved = {
  id: "1",
  name: "Main Key",
  username: "root",
  type: "key",
} as unknown as Credential;

function rowOf(element: HTMLElement): HTMLElement {
  return element.closest("[data-slot=form-row]") as HTMLElement;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe("CredentialForm", () => {
  it("shows each problem under its field after a save try", () => {
    render(
      <CredentialForm
        credential={null}
        folders={[]}
        hosts={[]}
        onDone={vi.fn()}
      />,
    );
    expect(screen.queryByText("hosts.credentialNameRequired")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    const nameError = screen.getByText("hosts.credentialNameRequired");
    expect(
      rowOf(nameError).contains(
        screen.getByLabelText("hosts.friendlyNameLabel"),
      ),
    ).toBe(true);
    const secretErrors = screen.getAllByText("hosts.credentialAuthRequired");
    expect(
      secretErrors.some((error) =>
        rowOf(error).contains(screen.getByLabelText("hosts.password")),
      ),
    ).toBe(true);
    expect(screen.getByText("hostEditor.fixErrors:2")).toBeTruthy();
    expect(api.createCredential).not.toHaveBeenCalled();
  });

  it("saves a new password credential and hands it back", async () => {
    const onDone = vi.fn();
    render(
      <CredentialForm
        credential={null}
        folders={[]}
        hosts={[]}
        onDone={onDone}
      />,
    );
    fireEvent.change(screen.getByLabelText("hosts.friendlyNameLabel"), {
      target: { value: "Ops" },
    });
    fireEvent.change(screen.getByLabelText("hosts.username"), {
      target: { value: "deploy" },
    });
    fireEvent.change(screen.getByLabelText("hosts.password"), {
      target: { value: "hunter2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.createCredential).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Ops",
        username: "deploy",
        password: "hunter2",
      }),
    );
  });

  it("says a saved passphrase stays only when there is one", () => {
    const form = (hasKeyPassword: boolean) =>
      render(
        <CredentialForm
          credential={{ ...saved, hasKey: true, hasKeyPassword } as Credential}
          folders={[]}
          hosts={[]}
          onDone={vi.fn()}
        />,
      );
    const row = () =>
      rowOf(screen.getByLabelText("hosts.keyPassphraseOptional")).textContent;
    form(false);
    expect(row()).not.toContain("credentials.savedLeaveEmpty");
    cleanup();
    form(true);
    expect(row()).toContain("credentials.savedLeaveEmpty");
  });

  it("offers Save as new only when opened from a host", () => {
    const host = { id: "3" } as unknown as Host;
    const { unmount } = render(
      <CredentialForm
        credential={saved}
        folders={[]}
        hosts={[]}
        onDone={vi.fn()}
      />,
    );
    expect(screen.queryByText("hosts.saveCredentialAsNewBtn")).toBeNull();
    expect(screen.getByText("credentials.editTitle")).toBeTruthy();
    expect(screen.getByText("deploy row")).toBeTruthy();
    unmount();
    render(
      <CredentialForm
        credential={saved}
        forHost={host}
        folders={[]}
        hosts={[]}
        onDone={vi.fn()}
      />,
    );
    expect(screen.getByText("hosts.saveCredentialAsNewBtn")).toBeTruthy();
  });

  it("asks about a field someone else saved too, and merges the rest", async () => {
    const conflict = {
      response: {
        data: {
          code: "EDIT_CONFLICT",
          changed: ["name", "key"],
          current: {
            ...saved,
            id: 1,
            authType: "key",
            name: "Theirs",
            editVersion: "now",
          },
        },
      },
    };
    api.updateCredential.mockRejectedValueOnce(conflict);
    const onDone = vi.fn();
    render(
      <CredentialForm
        credential={{ ...saved, editVersion: "old" }}
        folders={[]}
        hosts={[]}
        onDone={onDone}
      />,
    );
    fireEvent.change(screen.getByLabelText("hosts.friendlyNameLabel"), {
      target: { value: "Mine" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    fireEvent.click(
      await screen.findByRole("radio", { name: "editConflict.keepMine" }),
    );
    expect(screen.getByText("Theirs")).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "common.save" });
    await act(async () => {
      fireEvent.click(
        buttons.find((item) => !(item as HTMLButtonElement).disabled)!,
      );
    });
    const bodies = (api.updateCredential.mock.calls as unknown[][]).map(
      (call) => call[1],
    );
    expect(bodies).toMatchObject([
      { name: "Mine", editVersion: "old" },
      { name: "Mine", editVersion: "now" },
    ]);
    expect(bodies[1]).not.toHaveProperty("key");
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("cancels from the action row, and with Escape as a sub page", () => {
    const onDone = vi.fn();
    render(
      <CredentialForm
        credential={null}
        folders={[]}
        hosts={[]}
        subPage
        onDone={onDone}
      />,
    );
    fireEvent.keyDown(screen.getByLabelText("hosts.username"), {
      key: "Escape",
    });
    expect(onDone).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    expect(onDone).toHaveBeenCalledTimes(2);
  });
});

describe("CredentialForm with a secret manager", () => {
  const manager = () =>
    screen.getByRole("radio", { name: "hostEditor.secretManager" });
  const call = (name: string, value: string) =>
    act(() => (slot.props[name] as (value: string) => void)(value));
  const submit = () =>
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

  beforeEach(() => {
    slot.ready = true;
  });
  afterEach(() => {
    slot.ready = false;
  });

  const open = (credential: Credential | null) =>
    render(
      <CredentialForm
        credential={credential}
        folders={[]}
        hosts={[]}
        onDone={vi.fn()}
      />,
    );

  it("opens a referenced credential in the choice and saves it as it was", async () => {
    open({
      ...saved,
      type: "key",
      secretRefs: { key: "op://v/i/key", keyPassword: "op://v/i/pass" },
    } as Credential);
    expect(manager().getAttribute("aria-checked")).toBe("true");
    expect(slot.props.use).toBe("key");
    expect(slot.props.privateKey).toBe("op://v/i/key");
    await act(async () => submit());
    const body = api.updateCredential.mock.calls[0] as unknown[];
    expect(body[1]).toMatchObject({ authType: "key" });
    expect(body[1]).not.toHaveProperty("key");
    expect(body[1]).not.toHaveProperty("keyPassword");
  });

  it("saves a password reference and drops the saved key", async () => {
    open(saved);
    fireEvent.click(manager());
    call("onUse", "password");
    await act(async () => submit());
    expect(screen.getByText("credentials.referenceRequired")).toBeTruthy();
    expect(api.updateCredential).not.toHaveBeenCalled();
    call("onPassword", "vault://secret/a#password");
    await act(async () => submit());
    expect((api.updateCredential.mock.calls[0] as unknown[])[1]).toMatchObject({
      authType: "password",
      password: "vault://secret/a#password",
      key: null,
    });
  });

  it("never shows a saved plain password in the reference box", () => {
    open({
      ...saved,
      type: "password",
      password: "hunter2",
    } as Credential);
    fireEvent.click(manager());
    expect(slot.props.password).toBe("");
  });
});
