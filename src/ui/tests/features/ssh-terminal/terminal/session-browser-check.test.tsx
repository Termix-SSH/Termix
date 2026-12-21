import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { fixture } from "./session-fixture";
import { SessionPrompts } from "../../../../features/ssh-terminal/terminal/view/SessionPrompts";

afterEach(cleanup);

describe("Tailscale check mode in the terminal", () => {
  it("shows the login link on check_required and clears on completed", () => {
    const f = fixture();
    render(
      <SessionPrompts
        session={f.session}
        backgroundColor="black"
        inBroadcast={false}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    const url = "https://login.tailscale.com/a/abc123";
    act(() =>
      f.message("tailscale_check_required", {
        hostId: 9,
        url,
        message: `To authenticate, visit: ${url}`,
      }),
    );
    expect(
      screen.getByRole("dialog", { name: "sshAuth.browserCheckRequired" }),
    ).toBeTruthy();
    expect(screen.getByText(`To authenticate, visit: ${url}`)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "sshAuth.browserCheckOpen" }),
    ).toBeTruthy();
    act(() => f.message("tailscale_check_completed", { hostId: 9 }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
