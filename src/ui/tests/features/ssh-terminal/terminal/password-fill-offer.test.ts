import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

import { maybeOfferPasswordFill } from "../../../../features/ssh-terminal/terminal/session/password-fill";
import { getHostPassword } from "@/app-api";
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getHostPassword: vi.fn(),
}));
it.each([
  [true, null, true],
  [false, null, false],
  [undefined, "saved", true],
  [undefined, null, false],
] as const)(
  "checks saved flags before lookup (%s, %s)",
  async (flag, password, offered) => {
    const { session, confirm } = fixture({
      id: 9,
      hasPassword: flag === undefined ? undefined : false,
      hasSudoPassword: flag,
    });
    session.env.config.sudoPasswordAutoFill = true;
    vi.mocked(getHostPassword).mockReset().mockResolvedValue(password);
    maybeOfferPasswordFill(session, "[sudo] password for test: ");
    await new Promise((r) => setTimeout(r, 0));
    expect(confirm.mock.calls.length > 0).toBe(offered);
    expect(vi.mocked(getHostPassword).mock.calls.length > 0).toBe(
      flag === undefined,
    );
  },
);
