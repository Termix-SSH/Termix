import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SshConnectHost } from "../../../hosts/connect/types.js";
import type { Login } from "../../../credentials/change/types.js";
import { keyLogin, passwordLogin } from "./change-world.js";

/**
 * Changes logins on this very machine, so it only runs on a Windows CI runner
 * with the OpenSSH server, where change-login.yml made the accounts.
 */

vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async () => (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(true),
  },
}));
vi.mock("../../../sync/withheld-login.js", () => ({
  sharedLoginWithheld: async () => false,
  WITHHELD_LOGIN_MESSAGE: "",
}));

const { signIn } = await import("../../../credentials/change/sign-in.js");
const { RemoteLogin } = await import("../../../credentials/change/remote.js");

const wanted =
  process.platform === "win32" && process.env.TERMIX_CHANGE_HOSTS === "windows";
const first = passwordLogin("Old-Pass-1x-long");

// Only .NET calls: started from PowerShell 7, modules of 5.1 don't load.
const shell = (script: string) =>
  execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
  });
const open = async (username: string, login: Login) => {
  const answer = await signIn(
    { id: 0, ip: "127.0.0.1", port: 22, username } as SshConnectHost,
    login,
    "u1",
  );
  if (answer.ok === false) throw new Error(`${username}: ${answer.reason}`);
  return answer;
};
const works = (username: string, login: Login) =>
  open(username, login).then(
    (answer) => {
      answer.close();
      return "yes";
    },
    (error: Error) => error.message.split(": ")[1],
  );

describe.runIf(wanted).each([
  ["tplain", ""],
  ["tadmin", "root"],
])("Windows account %s", (user, root) => {
  let file: string;
  beforeAll(async () => {
    // The first login makes the profile folder.
    (await open(user, first)).close();
    file =
      user === "tadmin"
        ? "C:\\ProgramData\\ssh\\administrators_authorized_keys"
        : `C:\\Users\\${user}\\.ssh\\authorized_keys`;
  }, 60_000);

  it("gets a new password and its old one back", async () => {
    const next = passwordLogin(`N3w pass'"$x%;|&-long ü`);
    const session = await open(user, first);
    const remote = await RemoteLogin.open(session.client, null);
    expect(await remote.inspect(next, first)).toMatchObject({
      platform: "windows",
      user,
      root,
      local: true,
      canSetPassword: true,
    });
    await remote.setPassword(next.password!, first.password);
    expect(await works(user, next)).toBe("yes");
    expect(await works(user, first)).toBe("refused");
    await remote.restorePassword(next.password!, first.password);
    expect(await works(user, first)).toBe("yes");
    session.close();
  }, 120_000);

  it("says so when a rule refuses the password", async () => {
    const session = await open(user, first);
    const remote = await RemoteLogin.open(session.client, null);
    shell("net accounts /minpwlen:14");
    try {
      await expect(
        remote.setPassword("Sh0rt!", first.password),
      ).rejects.toMatchObject({ reason: "policy" });
    } finally {
      shell("net accounts /minpwlen:0");
    }
    expect(await works(user, first)).toBe("yes");
    session.close();
  }, 120_000);

  it("gets a new key in place of the old one", async () => {
    const [old, next] = [keyLogin(), keyLogin()];
    const session = await open(user, first);
    const remote = await RemoteLogin.open(session.client, null);
    await remote.addKey(old, first);
    expect(await works(user, old)).toBe("yes");
    const rights = () =>
      // AI only notes that Windows worked out the inherited ones.
      shell(`[IO.File]::GetAccessControl('${file}').Sddl`).replace(
        /D:(P?)AI/,
        "D:$1",
      );
    const before = rights();
    await remote.addKey(next, old);
    await remote.addKey(next, old);
    expect(await works(user, next)).toBe("yes");
    expect(await remote.dropKey(old, next)).toBe(true);
    expect(await remote.dropKey(old, next)).toBe(false);
    expect(await works(user, next)).toBe("yes");
    expect(await works(user, old)).toBe("refused");
    expect(rights()).toBe(before);
    expect(shell(`[IO.File]::ReadAllText('${file}')`).trim()).toBe(
      `${next.publicKey} termix`,
    );
    await expect(remote.dropKey(next, keyLogin())).rejects.toMatchObject({
      reason: "new-key-missing",
    });
    session.close();
  }, 120_000);
});
