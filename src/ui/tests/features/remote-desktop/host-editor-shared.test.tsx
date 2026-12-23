import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { RemoteDesktopForm } from "@/features/remote-desktop/remote-form";

const KEPT = vi.hoisted(() => "__kept__");
vi.mock("@/app-api", () => ({
  HOST_PROTOCOL_SECRET_KEPT: KEPT,
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/features/remote-desktop/GuacdProxyCard", () => ({
  GuacdProxyCard: () => null,
}));

import { HostEditorTelnetTab } from "@/features/remote-desktop/HostEditorTelnetTab";
import { HostEditorVncTab } from "@/features/remote-desktop/HostEditorVncTab";

const credentials = [{ id: "7", name: "Lab", username: "root" }];
const form = {
  guacamoleConfig: {},
  ardPort: 5900,
  ardAuthType: "direct",
  ardUser: "",
  ardPassword: KEPT,
  telnetPort: 23,
  telnetAuthType: "credential",
  telnetCredentialId: "",
} as unknown as RemoteDesktopForm;

describe("the parts protocol tabs share", () => {
  it("writes each protocol's own fields and never shows a saved password", () => {
    const setField = vi.fn();
    render(
      <HostEditorVncTab
        variant="ard"
        advanced={false}
        form={form}
        setField={setField}
        setGuacField={vi.fn()}
        credentials={credentials}
      />,
    );
    const password = screen.getByPlaceholderText("hosts.guac.passwordSaved");
    expect((password as HTMLInputElement).value).toBe("");
    fireEvent.focus(password);
    expect(setField).toHaveBeenCalledWith("ardPassword", "");
    fireEvent.click(screen.getByText("hosts.guac.authTypeCredential"));
    expect(setField).toHaveBeenCalledWith("ardAuthType", "credential");
  });

  it("offers saved credentials, and guacd rows named by their label", () => {
    const setField = vi.fn();
    const setGuacField = vi.fn();
    render(
      <HostEditorTelnetTab
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        credentials={credentials}
      />,
    );
    fireEvent.click(
      screen.getByRole("combobox", { name: "hosts.guac.storedCredential" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Lab (root)" }));
    expect(setField).toHaveBeenCalledWith("telnetCredentialId", "7");
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "hosts.guac.width" }),
      { target: { value: "800" } },
    );
    expect(setGuacField).toHaveBeenCalledWith("width", "800");
    // Telnet has no mouse to leave out of a recording.
    expect(screen.queryByText("hosts.guac.excludeMouse")).toBeNull();
  });
});
