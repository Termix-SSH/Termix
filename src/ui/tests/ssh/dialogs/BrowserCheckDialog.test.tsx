import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { BrowserCheckDialog } from "@/ssh/dialogs/BrowserCheckDialog";

afterEach(cleanup);

const URL = "https://login.tailscale.com/a/abc123";

describe("BrowserCheckDialog", () => {
  it("shows the server's text and opens the login link", () => {
    const onOpenUrl = vi.fn();
    render(
      <BrowserCheckDialog
        message={`To authenticate, visit:\n${URL}`}
        url={URL}
        waiting={false}
        onOpenUrl={onOpenUrl}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "sshAuth.browserCheckRequired" }),
    ).toBeTruthy();
    expect(screen.getByText(/To authenticate, visit/)).toBeTruthy();
    expect(screen.queryByText("sshAuth.browserCheckWaiting")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "sshAuth.browserCheckOpen" }),
    );
    expect(onOpenUrl).toHaveBeenCalledOnce();
  });

  it("waits once the link was opened, and cancels", () => {
    const onCancel = vi.fn();
    render(
      <BrowserCheckDialog
        message=""
        url={URL}
        waiting
        onOpenUrl={vi.fn()}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByText("sshAuth.browserCheckWaiting")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("has no open button without a link", () => {
    render(
      <BrowserCheckDialog
        message="Check needed"
        url=""
        waiting={false}
        onOpenUrl={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "sshAuth.browserCheckOpen" }),
    ).toBeNull();
  });
});
