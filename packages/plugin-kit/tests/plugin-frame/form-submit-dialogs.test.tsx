import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { installFormSubmitShim } from "@/plugin-frame/form-submit";
import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";

// Like a frame without allow-forms: the browser's own submit never fires.
const dropNativeSubmit = (event: Event) => {
  if (event.isTrusted) event.stopImmediatePropagation();
};

let uninstall = () => {};

beforeEach(() => {
  window.addEventListener("submit", dropNativeSubmit, true);
  uninstall = installFormSubmitShim(window);
});

afterEach(() => {
  uninstall();
  window.removeEventListener("submit", dropNativeSubmit, true);
  cleanup();
});

const host = { ip: "10.0.0.5", port: 22, username: "root" };

describe("connect dialogs in a sandboxed frame (#2045)", () => {
  it("sends the SSH password from the Connect button", async () => {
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
    fireEvent.change(
      screen.getByPlaceholderText("placeholders.enterPassword"),
      {
        target: { value: "hunter2" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "common.connect" }));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ password: "hunter2" }),
    );
  });

  it("sends the SSH password on Enter", async () => {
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
    const field = screen.getByPlaceholderText("placeholders.enterPassword");
    fireEvent.change(field, { target: { value: "hunter2" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ password: "hunter2" }),
    );
  });

  it("sends the second factor code", async () => {
    const onSubmit = vi.fn();
    render(
      <TOTPDialog isOpen prompt="" onSubmit={onSubmit} onCancel={vi.fn()} />,
    );
    fireEvent.change(screen.getByPlaceholderText("000000"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "sshAuth.totpVerify" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("123456"));
  });
});
