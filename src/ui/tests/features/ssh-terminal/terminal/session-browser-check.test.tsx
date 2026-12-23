import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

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

vi.mock("@/api/auth-methods-api", () => ({
  listStepUpFactors: async () => [],
}));

afterEach(cleanup);

describe("second factor before a terminal connects", () => {
  const ask = (requestTab: string) => {
    const f = fixture();
    const reconnect = vi.spyOn(f.session, "reconnect").mockReturnValue();
    render(
      <SessionPrompts
        session={f.session}
        backgroundColor="black"
        inBroadcast={false}
      />,
    );
    act(() =>
      f.message("access_required", {
        message: "Verify first",
        requestTab,
        requestKind: "verify",
      }),
    );
    return { f, reconnect };
  };

  it("asks inside the session, and Cancel leaves the error screen", () => {
    const { f, reconnect } = ask("connect-verify");
    expect(screen.getByText("auth.stepUp.connect")).toBeTruthy();
    fireEvent.click(screen.getByText("common.cancel"));
    expect(screen.queryByText("auth.stepUp.connect")).toBeNull();
    expect(f.session.state.accessRequestTab).toBeNull();
    expect(reconnect).not.toHaveBeenCalled();
  });

  it("leaves a plugin's own request tab alone", () => {
    ask("host-access");
    expect(screen.queryByText("auth.stepUp.connect")).toBeNull();
  });
});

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
