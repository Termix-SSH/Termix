import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  success: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const { ProxySettingsFields } =
  await import("@/features/sync/sync/ProxySettingsFields");

afterEach(() => {
  cleanup();
  delete (window as { electronAPI?: unknown }).electronAPI;
});

describe("ProxySettingsFields client certificate", () => {
  it("turns the certificate on and off", () => {
    const onChange = vi.fn();
    render(
      <ProxySettingsFields
        customHeaders={[]}
        basicAuth={null}
        clientCert={null}
        onChange={onChange}
      />,
    );
    const toggles = screen.getAllByRole("switch");
    fireEvent.click(toggles[toggles.length - 1]);
    expect(onChange).toHaveBeenCalledWith({
      clientCert: { pfx: "", passphrase: "", name: null },
    });
  });

  it("shows the saved file name", () => {
    render(
      <ProxySettingsFields
        customHeaders={[]}
        basicAuth={null}
        clientCert={{ pfx: "", passphrase: "", name: "me.pfx", set: true }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText("me.pfx")).toBeTruthy();
  });
});

describe("ProxySettingsFields headers and basic auth", () => {
  const show = (props: object) => {
    const onChange = vi.fn();
    render(
      <ProxySettingsFields
        customHeaders={[]}
        basicAuth={null}
        clientCert={null}
        onChange={onChange}
        {...props}
      />,
    );
    return onChange;
  };
  const type = (placeholder: string, value: string) =>
    fireEvent.change(screen.getByPlaceholderText(placeholder), {
      target: { value },
    });

  it("adds, edits and removes headers", () => {
    const onChange = show({ customHeaders: [{ name: "A", value: "1" }] });
    fireEvent.click(screen.getByText("sync.proxy.addHeader"));
    type("sync.proxy.headerName", "B");
    type("sync.proxy.headerValue", "2");
    fireEvent.click(screen.getByLabelText("sync.proxy.removeHeader"));
    expect(onChange.mock.calls.map(([next]) => next.customHeaders)).toEqual([
      [
        { name: "A", value: "1" },
        { name: "", value: "" },
      ],
      [{ name: "B", value: "1" }],
      [{ name: "A", value: "2" }],
      [],
    ]);
  });

  it("edits the basic login and says when a value is already saved", () => {
    const onChange = show({
      customHeaders: [{ name: "A", value: "", set: true }],
      basicAuth: { username: "me", password: "" },
    });
    expect(screen.getByPlaceholderText("sync.proxy.savedValue")).toBeTruthy();
    type("sync.proxy.username", "you");
    type("sync.proxy.password", "pw");
    fireEvent.click(screen.getAllByRole("switch")[0]);
    expect(onChange.mock.calls.map(([next]) => next.basicAuth)).toEqual([
      { username: "you", password: "" },
      { username: "me", password: "pw" },
      null,
    ]);
  });

  it("reads a chosen certificate file", async () => {
    const onChange = show({
      clientCert: { pfx: "", passphrase: "", name: null },
    });
    type("sync.proxy.certPassphrase", "pw");
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [new File(["abc"], "mine")] },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        clientCert: {
          pfx: btoa("abc"),
          passphrase: "",
          name: "mine",
          set: false,
        },
      }),
    );
  });
});

describe("ProxySettingsFields certificate chooser", () => {
  const empty = { pfx: "", passphrase: "", name: null };

  it("opens from the keyboard and says when a file is unreadable", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <ProxySettingsFields
        customHeaders={[]}
        basicAuth={null}
        clientCert={empty}
        onChange={onChange}
      />,
    );
    const input = container.querySelector<HTMLInputElement>("[type=file]");
    const opened = vi.fn();
    input?.addEventListener("click", opened);
    const button = screen.getByRole("button", {
      name: "sync.proxy.chooseCert",
    });
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(opened).toHaveBeenCalledOnce();

    fireEvent.change(input as HTMLInputElement, {
      target: { files: [new File([], "empty")] },
    });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("sync.proxy.certUnreadable"),
    );
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("ProxySettingsFields login proxy sign in (#1957)", () => {
  it("is hidden outside the desktop app", () => {
    render(
      <ProxySettingsFields
        customHeaders={[]}
        basicAuth={null}
        clientCert={null}
        onChange={() => {}}
        serverUrl="https://t.example"
      />,
    );
    expect(screen.queryByText("sync.proxy.signIn")).toBeNull();
  });

  it("puts the proxy's cookie in the headers in place of an old one", async () => {
    const proxySignIn = vi.fn(async () => ({ cookie: "authelia_session=new" }));
    (window as { electronAPI?: unknown }).electronAPI = { proxySignIn };
    const onChange = vi.fn();
    const onProxySignedIn = vi.fn();
    render(
      <ProxySettingsFields
        customHeaders={[
          { name: "cookie", value: "authelia_session=old" },
          { name: "X-Key", value: "k" },
        ]}
        basicAuth={null}
        clientCert={null}
        onChange={onChange}
        serverUrl=" https://t.example "
        onProxySignedIn={onProxySignedIn}
      />,
    );
    fireEvent.click(screen.getByText("sync.proxy.signIn"));
    const headers = [
      { name: "X-Key", value: "k" },
      { name: "Cookie", value: "authelia_session=new" },
    ];
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({ customHeaders: headers }),
    );
    expect(proxySignIn).toHaveBeenCalledWith(
      "https://t.example",
      "sync.proxy.signInTitle",
    );
    expect(onProxySignedIn).toHaveBeenCalledWith(headers);
  });

  it("changes nothing when the window is closed", async () => {
    const proxySignIn = vi.fn(async () => ({ cancelled: true }));
    (window as { electronAPI?: unknown }).electronAPI = { proxySignIn };
    const onChange = vi.fn();
    render(
      <ProxySettingsFields
        customHeaders={[]}
        basicAuth={null}
        clientCert={null}
        onChange={onChange}
        serverUrl="https://t.example"
      />,
    );
    fireEvent.click(screen.getByText("sync.proxy.signIn"));
    await waitFor(() => expect(proxySignIn).toHaveBeenCalled());
    expect(onChange).not.toHaveBeenCalled();
  });
});
