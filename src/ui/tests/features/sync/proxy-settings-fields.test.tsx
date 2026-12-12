import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@termix-ssh/plugin-sdk/frontend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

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
