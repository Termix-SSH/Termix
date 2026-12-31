import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { HostKeyVerificationDialog } from "@/ssh/dialogs/HostKeyVerificationDialog";

afterEach(cleanup);

const base = {
  isOpen: true,
  ip: "10.0.0.5",
  port: 22,
  hostname: "Testing",
  fingerprint: "SHA256:abc",
  keyType: "ssh-ed25519",
  algorithm: "ssh-ed25519",
};

function iconsIn(dialog: HTMLElement) {
  return dialog.querySelectorAll("svg:not(button svg)").length;
}

describe("HostKeyVerificationDialog", () => {
  it("shows the header icon once for a new host and accepts", () => {
    const onAccept = vi.fn();
    render(
      <HostKeyVerificationDialog
        {...base}
        scenario="new"
        onAccept={onAccept}
        onReject={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog", {
      name: "hostKey.verifyNewHost",
    });
    expect(iconsIn(dialog)).toBe(1);
    expect(screen.queryByText("hostKey.firstConnectionTitle")).toBeNull();
    expect(screen.getByText("hostKey.firstConnectionDescription")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "hostKey.acceptAndContinue" }),
    );
    expect(onAccept).toHaveBeenCalledOnce();
  });

  it("shows the header icon once for a changed key and both prints", () => {
    render(
      <HostKeyVerificationDialog
        {...base}
        scenario="changed"
        oldFingerprint="SHA256:old"
        onAccept={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog", {
      name: "hostKey.keyChangedWarning",
    });
    expect(iconsIn(dialog)).toBe(1);
    expect(screen.queryByText("hostKey.securityWarning")).toBeNull();
    expect(screen.getByText("hostKey.keyChangedDescription")).toBeTruthy();
    expect(screen.getByText("hostKey.previousKey")).toBeTruthy();
  });
});
