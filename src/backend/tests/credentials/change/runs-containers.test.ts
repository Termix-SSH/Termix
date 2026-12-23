import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Login } from "../../../credentials/change/types.js";
import {
  DISTROS,
  FIRST_PASSWORD,
  startChangeHost,
  type ChangeHost,
} from "../../fixtures/change-hosts/containers.js";
import {
  keyLogin,
  openChangeWorld,
  passwordLogin,
  type ChangeWorld,
} from "./change-world.js";

/** Whole changes, from the saved credential to the account on a real system. */

vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async () => (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(true),
  },
}));

describe.runIf(DISTROS.length).each(DISTROS)("on %s", (distro) => {
  let box: ChangeHost;
  let w: ChangeWorld;
  let signIn: typeof import("../../../credentials/change/sign-in.js").signIn;
  beforeAll(async () => {
    [box, w] = await Promise.all([startChangeHost(distro), openChangeWorld()]);
    ({ signIn } = await import("../../../credentials/change/sign-in.js"));
  }, 180_000);
  afterAll(async () => {
    await w?.close();
    await box?.stop();
  });
  beforeEach(() => w.reset());

  const first = passwordLogin(FIRST_PASSWORD);
  const host = (user: string, credential: number, login: Login) =>
    w.host(user, credential, login, {}, { port: box.port });
  const works = async (user: string, login: Login) => {
    const answer = await signIn(
      { id: 0, ip: "127.0.0.1", port: box.port, username: user },
      login,
      "u1",
    );
    if (answer.ok === false) return answer.reason;
    answer.close();
    return "yes";
  };
  const givePassword = (user: string, value: string) =>
    box.sh(`echo '${user}:${value}' | chpasswd`);
  const giveKey = (user: string, login: Login) =>
    box.sh(
      `d=~${user}/.ssh; mkdir -p $d && echo '${login.publicKey}' > $d/authorized_keys && chown -R ${user}: $d && chmod 700 $d && chmod 600 $d/authorized_keys`,
    );

  it("changes passwords and shows them to nobody", async () => {
    const users = ["nopw", "boss", "root", "plain"];
    for (const user of users) await givePassword(user, FIRST_PASSWORD);
    const credential = await w.credential(first, { username: null });
    const ids: number[] = [];
    for (const user of users) ids.push(await host(user, credential, first));
    // Everything any process was started with, looked at all the time.
    await box.sh(
      "rm -f /tmp/seen /tmp/stop; (while [ ! -f /tmp/stop ]; do cat /proc/[0-9]*/cmdline /proc/[0-9]*/environ 2>/dev/null | tr '\\0' ' '; done > /tmp/seen; touch /tmp/over) >/dev/null 2>&1 &",
    );
    const next = passwordLogin("Fr3sh-Horse'Staple%7");
    const change = await w.change(credential, next, ids);
    await box.sh(
      "touch /tmp/stop; while [ ! -f /tmp/over ]; do sleep 0.1; done; rm /tmp/over",
    );
    expect(change.byHost).toEqual({
      nopw: "done",
      boss: "done",
      root: "done",
      plain: "done",
    });
    for (const user of users) {
      expect(await works(user, next), user).toBe("yes");
      expect(await works(user, first), user).toBe("refused");
    }
    for (const secret of ["Fr3sh-Horse", FIRST_PASSWORD]) {
      expect(
        (await box.sh(`grep -ac '${secret}' /tmp/seen || true`)).trim(),
      ).toBe("0");
      expect(await box.logs()).not.toContain(secret);
      expect(
        (
          await box.sh(
            `grep -rlF '${secret}' /var/log /tmp 2>/dev/null || true`,
          )
        ).trim(),
      ).toBe("");
    }
    expect(await box.sh("wc -c < /tmp/seen")).not.toBe("0\n");
    // What ran in the container was watched, so the scripts have to be in it.
    expect(await box.sh("grep -c TERMIX_S /tmp/seen || true")).not.toBe("0\n");
  }, 90_000);

  it("changes keys", async () => {
    const [old, next] = [keyLogin(), keyLogin()];
    const credential = await w.credential(old, { username: null });
    const ids: number[] = [];
    for (const user of ["plain", "root"]) {
      await giveKey(user, old);
      ids.push(await host(user, credential, old));
    }
    const change = await w.change(credential, next, ids);
    expect(change.byHost).toEqual({ plain: "done", root: "done" });
    for (const user of ["plain", "root"]) {
      expect(await works(user, next)).toBe("yes");
      expect(await works(user, old)).toBe("refused");
      expect((await box.sh(`cat ~${user}/.ssh/authorized_keys`)).trim()).toBe(
        `${next.publicKey} termix`,
      );
    }
  }, 60_000);

  it("keeps the old password when a rule refuses the new one", async () => {
    await givePassword("plain", FIRST_PASSWORD);
    const credential = await w.credential(first);
    const id = await host("plain", credential, first);
    const weak = passwordLogin("abc");
    const change = await w.change(credential, weak, [id]);
    expect(change.byHost.plain).toBe("kept: policy");
    expect(await works("plain", first)).toBe("yes");
    expect(await works("plain", weak)).toBe("refused");
  }, 60_000);

  it("puts the old password back when the new one is expired at once", async () => {
    if (distro === "alpine") return; // busybox has no expiry
    await givePassword("nopw", FIRST_PASSWORD);
    await box.sh(
      `mv /usr/sbin/chpasswd /usr/sbin/chpasswd.real; printf '#!/bin/sh\\n/usr/sbin/chpasswd.real "$@" && case "$*" in *-e*) ;; *) chage -d 0 nopw ;; esac\\n' > /usr/sbin/chpasswd; chmod 755 /usr/sbin/chpasswd`,
    );
    try {
      const credential = await w.credential(first);
      const id = await host("nopw", credential, first);
      const next = passwordLogin("Fr3sh-Horse-Staple7");
      const change = await w.change(credential, next, [id]);
      expect(change.byHost.nopw).toBe("kept: new-must-change");
      expect(await works("nopw", first)).toBe("yes");
      expect(await works("nopw", next)).toBe("refused");
    } finally {
      await box.sh("mv /usr/sbin/chpasswd.real /usr/sbin/chpasswd");
    }
  }, 60_000);

  it("does not go from a key to a password where the server takes none", async () => {
    const old = keyLogin();
    await giveKey("nopw", old);
    await givePassword("nopw", FIRST_PASSWORD);
    await box.sh(
      "cp /etc/ssh/sshd_config /tmp/conf; printf 'Match User nopw\\n  PasswordAuthentication no\\n  KbdInteractiveAuthentication no\\n' >> /etc/ssh/sshd_config; kill -HUP 1; sleep 0.5",
    );
    try {
      const credential = await w.credential(old);
      const id = await host("nopw", credential, old);
      const change = await w.change(
        credential,
        passwordLogin("Fr3sh-Horse-Staple7"),
        [id],
      );
      expect(change.byHost.nopw).toBe("kept: no-passwords");
      expect(await works("nopw", old)).toBe("yes");
    } finally {
      await box.sh("cp /tmp/conf /etc/ssh/sshd_config; kill -HUP 1; sleep 0.5");
    }
    // Untouched, not just unusable.
    expect(await works("nopw", first)).toBe("yes");
  }, 60_000);
});
