import { describe, expect, it, vi } from "vitest";
import { resolveAttemptCredentials } from "../../../features/ssh-terminal/connect-host.js";

/** A connect for a host on a saved login, with what the browser sent. */
async function loginUsed(
  saved: { password?: string },
  sent: { password?: string; userTypedLogin?: boolean },
) {
  const attempt = {
    id: 9,
    credentialId: 3,
    username: "root",
    password: sent.password,
    hostConfig: { userTypedLogin: sent.userTypedLogin },
    resolvedHostData: { username: "deploy", ...saved },
    sendLog: vi.fn(),
    tunnel: { enabled: false },
  } as unknown as Parameters<typeof resolveAttemptCredentials>[1];
  const connection = {
    userId: "user-1",
    ws: { send: vi.fn() },
    sshLogger: { warn: vi.fn() },
  } as unknown as Parameters<typeof resolveAttemptCredentials>[0];
  await resolveAttemptCredentials(connection, attempt);
  return attempt.resolvedCredentials?.password;
}

describe("a password typed for a saved login", () => {
  it("is used when the saved login has none", async () => {
    await expect(loginUsed({}, { password: "typed" })).resolves.toBe("typed");
  });

  it("replaces a saved one that the person typed over", async () => {
    await expect(
      loginUsed(
        { password: "old" },
        { password: "typed", userTypedLogin: true },
      ),
    ).resolves.toBe("typed");
  });

  it("does not replace a saved one the browser only echoed", async () => {
    await expect(
      loginUsed({ password: "saved" }, { password: "stale" }),
    ).resolves.toBe("saved");
  });
});
