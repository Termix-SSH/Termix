import ssh2 from "ssh2";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SshConnectHost } from "../../../hosts/connect/types.js";
import type { Login } from "../../../credentials/change/types.js";
import {
  DISTROS,
  RUNS,
  FIRST_PASSWORD,
  startChangeHost,
  type ChangeHost,
} from "../../fixtures/change-hosts/containers.js";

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

function newKey(): Login {
  const pair = ssh2.utils.generateKeyPairSync("ed25519");
  return {
    kind: "key",
    password: null,
    key: pair.private,
    keyPassword: null,
    publicKey: pair.public,
  };
}
const password = (value: string): Login => ({
  kind: "password",
  password: value,
  key: null,
  keyPassword: null,
  publicKey: null,
});

describe.runIf(RUNS).each(DISTROS)("on %s", (distro) => {
  let box: ChangeHost;
  beforeAll(async () => {
    box = await startChangeHost(distro);
  }, 180_000);
  afterAll(() => box?.stop());

  const host = (username: string) =>
    ({
      id: 0,
      ip: "127.0.0.1",
      port: box.port,
      username,
    }) as SshConnectHost;
  const open = async (user: string, login: Login) => {
    const answer = await signIn(host(user), login, "u1");
    if (!answer.ok) throw new Error(`${distro} ${user}: ${answer.reason}`);
    return answer;
  };
  const works = async (user: string, login: Login) => {
    const answer = await signIn(host(user), login, "u1");
    if (answer.ok) answer.close();
    return answer.ok ? "yes" : answer.reason;
  };
  const home = (user: string) => (user === "root" ? "/root" : `/home/${user}`);

  // root, sudo with a password, sudo without one, and no sudo at all.
  it.each(["root", "boss", "nopw", "plain"])(
    "changes the password of %s and puts it back",
    async (user) => {
      const old = password(FIRST_PASSWORD);
      const next = password(`N3w pass'"\\$x%s;|&-long`);
      const session = await open(user, old);
      const remote = await RemoteLogin.open(session.client, FIRST_PASSWORD);
      const facts = await remote.inspect(next, old);
      expect(facts).toMatchObject({
        platform: "posix",
        user,
        local: true,
        canSetPassword: true,
        root: { root: "root", boss: "password", nopw: "sudo", plain: "" }[user],
      });
      await remote.setPassword(next.password!, old.password);
      expect(await works(user, next)).toBe("yes");
      expect(await works(user, old)).toBe("refused");
      await remote.restorePassword(next.password!, old.password);
      expect(await works(user, old)).toBe("yes");
      expect(await works(user, next)).toBe("refused");
      session.close();
    },
    90_000,
  );

  it.each(["root", "nopw", "plain"])(
    "changes the key of %s and touches no other line",
    async (user) => {
      const [old, next, other] = [newKey(), newKey(), newKey()];
      const dir = `${home(user)}/.ssh`;
      const file = `${dir}/authorized_keys`;
      // No line break at the end, options, a comment and a stranger's key.
      await box.sh(`mkdir -p ${dir} && cat > ${file} <<'E'
# keep me
${other.publicKey} someone
E
printf '%s' 'no-pty,command="sh -c \\"$SSH_ORIGINAL_COMMAND\\"" ${old.publicKey} mine' >> ${file}
chown -R ${user}: ${dir}; chmod 700 ${dir}; chmod 640 ${file}`);
      const session = await open(user, old);
      const remote = await RemoteLogin.open(session.client, null);
      expect(await remote.inspect(next, old)).toMatchObject({
        hasOldKey: true,
        hasNewKey: false,
        keysWritable: true,
        keysOff: false,
      });
      await remote.addKey(next, old);
      await remote.addKey(next, old);
      expect(await works(user, next)).toBe("yes");
      expect(await works(user, old)).toBe("yes");
      expect(await remote.dropKey(old, next)).toBe(true);
      expect(await remote.dropKey(old, next)).toBe(false);
      expect(await works(user, old)).toBe("refused");
      expect(await works(user, next)).toBe("yes");
      expect(await box.sh(`cat ${file}`)).toBe(
        `# keep me\n${other.publicKey} someone\nno-pty,command="sh -c \\"$SSH_ORIGINAL_COMMAND\\"" ${next.publicKey} termix\n`,
      );
      expect(
        (await box.sh(`stat -c '%a %U' ${file}; ls -A ${dir}`)).trim(),
      ).toBe(`640 ${user}\nauthorized_keys`);
      await expect(remote.dropKey(next, newKey())).rejects.toMatchObject({
        reason: "new-key-missing",
      });
      session.close();
    },
    90_000,
  );

  it("finds the key file the server was told to use", async () => {
    const old = newKey();
    const next = newKey();
    await box.sh(
      `mkdir -p /etc/ssh/keys && echo '${old.publicKey}' > /etc/ssh/keys/nopw && chmod 644 /etc/ssh/keys/nopw && cp /etc/ssh/sshd_config /tmp/conf && printf 'Match User nopw\\n  AuthorizedKeysFile /etc/ssh/keys/%%u\\n' >> /etc/ssh/sshd_config; kill -HUP 1; sleep 0.5`,
    );
    try {
      const session = await open("nopw", old);
      const remote = await RemoteLogin.open(session.client, null);
      await remote.addKey(next, old);
      expect(await works("nopw", next)).toBe("yes");
      expect(await remote.dropKey(old, next)).toBe(true);
      expect(await box.sh("cat /etc/ssh/keys/nopw")).toBe(
        `${next.publicKey} termix\n`,
      );
      session.close();
    } finally {
      await box.sh("cp /tmp/conf /etc/ssh/sshd_config; kill -HUP 1; sleep 0.5");
    }
  }, 60_000);

  it("starts a key file where there was none", async () => {
    await box.sh("rm -rf /home/boss/.ssh");
    const session = await open("boss", password(FIRST_PASSWORD));
    const remote = await RemoteLogin.open(session.client, FIRST_PASSWORD);
    const next = newKey();
    await remote.addKey(next, password(FIRST_PASSWORD));
    expect(await works("boss", next)).toBe("yes");
    expect(
      (
        await box.sh(
          "stat -c '%a %U' /home/boss/.ssh /home/boss/.ssh/authorized_keys",
        )
      ).trim(),
    ).toBe("700 boss\n600 boss");
    session.close();
  }, 60_000);

  it("adds a key next to others and says when it was there", async () => {
    const [mine, next] = [newKey(), newKey()];
    const file = "/home/plain/.ssh/authorized_keys";
    await box.sh(
      `mkdir -p /home/plain/.ssh && printf '%s' '${mine.publicKey} mine' > ${file} && chown -R plain: /home/plain/.ssh && chmod 700 /home/plain/.ssh && chmod 600 ${file}`,
    );
    const session = await open("plain", mine);
    const remote = await RemoteLogin.open(session.client, null);
    const line = { publicKey: `${next.publicKey} it's; me@laptop` };
    expect(await remote.addKey(line, null)).toBe(true);
    expect(await remote.addKey(line, null)).toBe(false);
    expect(await works("plain", mine)).toBe("yes");
    expect(await works("plain", next)).toBe("yes");
    expect(await box.sh(`cat ${file}`)).toBe(
      `${mine.publicKey} mine\n${line.publicKey}\n`,
    );
    session.close();
  }, 60_000);

  it("reads how long a password has to stay", async () => {
    await box.sh("chage -m 3 plain 2>/dev/null || true");
    const session = await open("plain", password(FIRST_PASSWORD));
    const remote = await RemoteLogin.open(session.client, null);
    const facts = await remote.inspect(newKey(), password(FIRST_PASSWORD));
    const hasChage = (await box.sh("command -v chage || true")).trim() !== "";
    expect(facts.minDays).toBe(hasChage ? 3 : 0);
    await box.sh("chage -m 0 plain 2>/dev/null || true");
    session.close();
  }, 60_000);
});
