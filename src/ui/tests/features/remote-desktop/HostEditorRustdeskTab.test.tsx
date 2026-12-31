import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import {
  HOST_PROTOCOL_SECRET_KEPT,
  type HostEditorSectionProps,
} from "@/app-api";
import { HostEditorRustdeskTab } from "@/features/remote-desktop/HostEditorRustdeskTab";
import { remoteDesktopForm } from "@/features/remote-desktop/remote-form";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

function show(
  settings: Record<string, unknown>,
  props: Partial<ComponentProps<typeof HostEditorRustdeskTab>> = {},
  login: Record<string, unknown> = {},
) {
  const { form } = remoteDesktopForm({
    form: {
      pluginSettings: { "remote-desktop": settings },
      protocolAuth: { rustdesk: login },
    },
  } as unknown as HostEditorSectionProps);
  const setField = vi.fn();
  const setGuacField = vi.fn();
  const view = render(
    <HostEditorRustdeskTab
      form={form}
      setField={setField}
      setGuacField={setGuacField}
      {...props}
    />,
  );
  const advanced = view.container.querySelector("details")!;
  return { setField, setGuacField, advanced };
}

const K = "hosts.rustdesk";

describe("HostEditorRustdeskTab", () => {
  it("lets the user pick the name the remote device shows", () => {
    const { setGuacField } = show({});
    fireEvent.change(screen.getByLabelText("hosts.guac.clientName"), {
      target: { value: "IT Support" },
    });
    expect(setGuacField).toHaveBeenCalledWith("client-name", "IT Support");
  });

  it("asks for the ID and password, the rest sits under Advanced", () => {
    const { setField, advanced } = show({ rustdeskId: "123456789" });
    expect(advanced.open).toBe(false);
    expect(within(advanced).queryByLabelText(`${K}.id`)).toBeNull();
    fireEvent.change(screen.getByLabelText(`${K}.id`), {
      target: { value: "422 251 264" },
    });
    expect(setField).toHaveBeenCalledWith("rustdeskId", "422 251 264");
    fireEvent.change(screen.getByLabelText("hosts.guac.password"), {
      target: { value: "pw" },
    });
    expect(setField).toHaveBeenCalledWith("rustdeskPassword", "pw");
    // Relay and key belong to an own server.
    expect(within(advanced).getByLabelText(`${K}.idServer`)).toBeTruthy();
    expect(screen.queryByLabelText(`${K}.key`)).toBeNull();
    expect(screen.queryByText(`${K}.allowPlain`)).toBeNull();
  });

  it("opens Advanced with relay and key for an own server", () => {
    const { setField, advanced } = show({ rustdeskIdServer: "rs.example.com" });
    expect(advanced.open).toBe(true);
    for (const [label, key] of [
      ["idServer", "rustdeskIdServer"],
      ["relayServer", "rustdeskRelayServer"],
      ["key", "rustdeskKey"],
    ]) {
      fireEvent.change(within(advanced).getByLabelText(`${K}.${label}`), {
        target: { value: "x" },
      });
      expect(setField).toHaveBeenCalledWith(key, "x");
    }
  });

  it("asks for the port instead of the ID for direct IP", () => {
    const { setField, advanced } = show({ rustdeskDirect: true });
    expect(screen.queryByLabelText(`${K}.id`)).toBeNull();
    expect(screen.queryByLabelText(`${K}.idServer`)).toBeNull();
    fireEvent.change(screen.getByLabelText(`${K}.port`), {
      target: { value: "9000" },
    });
    expect(setField).toHaveBeenCalledWith("rustdeskPort", 9000);
    const [direct, plain] = within(advanced).getAllByRole("switch");
    fireEvent.click(direct);
    expect(setField).toHaveBeenCalledWith("rustdeskDirect", false);
    fireEvent.click(plain);
    expect(setField).toHaveBeenCalledWith("rustdeskAllowPlain", true);
  });

  it("takes a saved credential", () => {
    const { setField } = show(
      {},
      { credentials: [{ id: "4", name: "desk", username: "" }] },
      { authType: "credential", credentialId: "4" },
    );
    expect(screen.queryByLabelText("hosts.guac.password")).toBeNull();
    fireEvent.click(screen.getByText("hosts.guac.authTypeDirect"));
    expect(setField).toHaveBeenCalledWith("rustdeskAuthType", "direct");
    fireEvent.click(screen.getByText("hosts.guac.authTypeCredential"));
    expect(setField).toHaveBeenCalledWith("rustdeskAuthType", "credential");
  });

  it("never shows a saved password and clears it on focus", () => {
    const { setField } = show({}, {}, { password: HOST_PROTOCOL_SECRET_KEPT });
    const input = screen.getByLabelText<HTMLInputElement>(
      "hosts.guac.password",
    );
    expect(input.value).toBe("");
    fireEvent.focus(input);
    expect(setField).toHaveBeenCalledWith("rustdeskPassword", "");
  });

  it("offers sound and clipboard switches on their own", () => {
    const { setGuacField } = show({}, { basic: false });
    expect(screen.queryByLabelText(`${K}.id`)).toBeNull();
    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(3);
    fireEvent.click(switches[0]);
    expect(setGuacField).toHaveBeenCalledWith("disable-audio", true);
  });
});
