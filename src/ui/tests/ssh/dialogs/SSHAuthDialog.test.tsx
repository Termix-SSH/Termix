import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";

afterEach(cleanup);

const host = { ip: "10.0.0.1", port: 22, username: "root", name: "Box" };

describe("SSHAuthDialog", () => {
  it("titles itself with the reason and sends a password", () => {
    const onSubmit = vi.fn();
    render(
      <SSHAuthDialog
        isOpen
        reason="auth_failed"
        hostInfo={host}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "auth.sshAuthenticationFailed" }),
    ).toBeTruthy();
    expect(screen.getByText("Box (root@10.0.0.1:22)")).toBeTruthy();
    expect(screen.getByRole("tablist").dataset.slot).toBe("button-group");
    fireEvent.change(
      screen.getByPlaceholderText("placeholders.enterPassword"),
      { target: { value: "pw" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "common.connect" }));
    expect(onSubmit).toHaveBeenCalledWith({ password: "pw" });
  });

  it("switches to a key and sends it", () => {
    const onSubmit = vi.fn();
    render(
      <SSHAuthDialog
        isOpen
        reason="no_keyboard"
        hostInfo={host}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "credentials.sshKey" }));
    fireEvent.change(
      screen.getByPlaceholderText("placeholders.pastePrivateKey"),
      { target: { value: "KEY" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "common.connect" }));
    expect(onSubmit).toHaveBeenCalledWith({ sshKey: "KEY" });
  });
});
