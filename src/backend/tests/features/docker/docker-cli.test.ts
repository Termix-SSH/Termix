import { describe, expect, it } from "vitest";
import {
  SUDO_PRELUDE,
  cliFromSettings,
  cliPathRefused,
  consoleCommand,
  containerCommand,
  normalizeCliPath,
  prepareExec,
  type DockerCli,
} from "../../../features/docker/docker-cli.js";

const QNAP = "/share/CACHEDEV1_DATA/.qpkg/container-station/bin/docker";

describe("docker CLI path", () => {
  it("accepts plain absolute paths", () => {
    expect(normalizeCliPath(QNAP)).toBe(QNAP);
    expect(normalizeCliPath("  /usr/local/bin/podman ")).toBe(
      "/usr/local/bin/podman",
    );
    expect(normalizeCliPath("")).toBeNull();
    expect(normalizeCliPath(undefined)).toBeNull();
  });

  it("refuses relative paths and shell characters", () => {
    for (const bad of [
      "docker",
      "bin/docker",
      "/usr/bin/docker; rm -rf /",
      "/usr/bin/$(id)",
      "/usr/bin/`id`",
      "/usr/bin/docker|cat",
      "/usr/bin/docker'",
      '/usr/bin/"docker"',
      "/usr/bin/docker\nid",
      "/usr/../bin/docker",
      "/usr/bin/",
    ]) {
      expect(normalizeCliPath(bad), bad).toBeNull();
    }
    expect(cliPathRefused({ dockerPath: "docker" })).toBe(true);
    expect(cliPathRefused({ dockerPath: "" })).toBe(false);
    expect(cliPathRefused({ dockerPath: QNAP })).toBe(false);
  });

  it("calls the path quoted, and the runtime when there is none", () => {
    const cli = cliFromSettings({ dockerPath: QNAP });
    expect(containerCommand(cli, "ps")).toMatch(new RegExp(`'${QNAP}' ps$`));
    expect(containerCommand(cliFromSettings({}), "ps")).toMatch(/ docker ps$/);
    expect(
      containerCommand(cliFromSettings({ containerRuntime: "podman" }), "ps"),
    ).toMatch(/ podman ps$/);
    expect(containerCommand(cli, "ps", true)).toBe("docker ps");
  });
});

describe("podman compose", () => {
  it("asks for no banner, so the answer can be read", () => {
    const podman = cliFromSettings({ containerRuntime: "podman" });
    expect(containerCommand(podman, "compose ls")).toContain(
      "PODMAN_COMPOSE_WARNING_LOGS=false",
    );
    expect(containerCommand(podman, "ps")).not.toContain("PODMAN_COMPOSE");
    expect(containerCommand(cliFromSettings({}), "compose ls")).not.toContain(
      "PODMAN_COMPOSE",
    );
  });
});

describe("docker through sudo", () => {
  const password: DockerCli = {
    runtime: "docker",
    path: null,
    sudo: "password",
    sudoPassword: "s3cret pw",
  };

  it("defaults to running directly", () => {
    expect(cliFromSettings({}).sudo).toBe("none");
    expect(cliFromSettings({ dockerSudo: "bogus" }).sudo).toBe("none");
    expect(containerCommand(cliFromSettings({}), "ps")).not.toContain("sudo");
  });

  it("runs every call with sudo -n in both sudo modes", () => {
    for (const mode of ["password", "passwordless"]) {
      const cli = cliFromSettings({ dockerSudo: mode });
      expect(containerCommand(cli, "ps")).toMatch(
        /^sudo -n env PATH=".*" docker ps$/,
      );
    }
  });

  it("puts the password on stdin, never in the command", () => {
    const run = prepareExec(password, containerCommand(password, "ps"));
    expect(run.command.startsWith(SUDO_PRELUDE)).toBe(true);
    expect(run.command).not.toContain("s3cret");
    expect(run.stdin).toBe("s3cret pw\n");
  });

  it("sends no password for passwordless sudo or commands without docker", () => {
    const passwordless: DockerCli = { ...password, sudo: "passwordless" };
    expect(
      prepareExec(passwordless, containerCommand(passwordless, "ps")).stdin,
    ).toBeNull();
    expect(prepareExec(password, "mkdir -p /opt/stacks").stdin).toBeNull();
    expect(
      prepareExec({ ...password, sudoPassword: undefined }, "sudo -n env x")
        .stdin,
    ).toBeNull();
  });

  it("refuses a password with a line break", () => {
    expect(() =>
      prepareExec(
        { ...password, sudoPassword: "a\nb" },
        containerCommand(password, "ps"),
      ),
    ).toThrow(/line break/);
  });

  it("makes the console pty on the host in password mode", () => {
    const run = consoleCommand(password, "exec -it abc /bin/sh", {
      cols: 100,
      rows: 30,
    });
    expect(run.pty).toBe(false);
    expect(run.stdin).toBe("s3cret pw\n");
    expect(run.command).toContain("sudo -n env script -qfec");
    expect(run.command).toContain("stty rows 30 cols 100");
    expect(run.command).not.toContain("s3cret");

    const plain = consoleCommand(
      cliFromSettings({ dockerSudo: "passwordless" }),
      "exec -it abc /bin/sh",
      { cols: 100, rows: 30 },
    );
    expect(plain.pty).toBe(true);
    expect(plain.stdin).toBeNull();
  });
});
