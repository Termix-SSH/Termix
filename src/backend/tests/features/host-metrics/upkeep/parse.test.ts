import { describe, expect, it } from "vitest";
import {
  failReason,
  isKernel,
  parseCheck,
} from "../../../../features/host-metrics/upkeep/parse.js";
import * as recorded from "./recorded-checks.js";

const names = (list: { name: string }[] | null) => list?.map((p) => p.name);

describe("reading what the check script printed", () => {
  it("reads apt with its security updates", () => {
    const check = parseCheck(recorded.debian);
    expect(check).toMatchObject({ manager: "apt", held: 0, error: null });
    expect(check.bootId).toBe("00000000-1111-2222-3333-444444444444");
    expect(check.packages[0]).toEqual({
      name: "base-files",
      from: "12.4+deb12u4",
      to: "12.4+deb12u15",
    });
    expect(names(check.security)).toEqual(["bsdutils", "login", "perl-base"]);
  });

  it("marks a package apt brings in new", () => {
    expect(parseCheck(recorded.ubuntu).packages.at(-1)).toEqual({
      name: "libdb5.3t64",
      from: null,
      to: "5.3.28+dfsg2-7",
    });
  });

  it("counts what apt keeps back or defers", () => {
    const text = recorded.debian.replace(
      "The following packages will be upgraded:",
      "The following packages have been kept back:\n  linux-image-amd64 docker-ce\nThe following upgrades have been deferred due to phasing:\n  snapd\nThe following packages will be upgraded:",
    );
    expect(parseCheck(text).held).toBe(3);
  });

  it("reads dnf and yum with the installed versions", () => {
    expect(parseCheck(recorded.rocky)).toMatchObject({
      manager: "dnf",
      error: null,
    });
    expect(parseCheck(recorded.rocky).packages[3]).toEqual({
      name: "bash.x86_64",
      from: "5.1.8-6.el9_1",
      to: "5.1.8-9.el9",
    });
    expect(parseCheck(recorded.fedora).security).toHaveLength(5);
    const centos = parseCheck(recorded.centos7);
    expect(centos.manager).toBe("yum");
    expect(centos.packages[1]).toEqual({
      name: "bind-license.noarch",
      from: "32:9.11.4-26.P2.el7",
      to: "32:9.11.4-26.P2.el7_9.16",
    });
    // CentOS never published which updates are for security.
    expect(centos.security).toBeNull();
  });

  it("joins a name an old yum broke onto its own line", () => {
    const text = recorded.centos7.replace(
      "bash.x86_64                        4.2.46-35.el7_9                       updates",
      "a-very-long-package-name-that-does-not-fit.x86_64\n                                   4.2.46-35.el7_9                       updates",
    );
    expect(parseCheck(text).packages[0]).toMatchObject({
      name: "a-very-long-package-name-that-does-not-fit.x86_64",
      to: "4.2.46-35.el7_9",
    });
  });

  it("reads zypper, without patches and removed packages", () => {
    const leap = parseCheck(recorded.leap);
    expect(leap.packages).toEqual([
      {
        name: "curl",
        from: "8.6.0-150600.4.21.1",
        to: "8.14.1-150600.4.40.1",
      },
      {
        name: "libcurl4",
        from: "8.6.0-150600.4.21.1",
        to: "8.14.1-150600.4.40.1",
      },
    ]);
    expect(names(leap.security)).toEqual(["curl", "libcurl4"]);
    const tumbleweed = parseCheck(recorded.tumbleweed);
    expect(names(tumbleweed.packages)).toEqual([
      "krb5",
      "libbrotlicommon1",
      "libbrotlidec1",
      "libcom_err2",
    ]);
    expect(tumbleweed.security).toBeNull();
  });

  it("reads pacman and leaves ignored packages out", () => {
    const check = parseCheck(
      recorded.arch.replace("4.2.2-1", "4.2.2-1 [ignored]"),
    );
    expect(check.packages).toHaveLength(4);
    expect(check).toMatchObject({ manager: "pacman", held: 1, security: null });
  });

  it("reads apk", () => {
    expect(parseCheck(recorded.alpine)).toMatchObject({
      manager: "apk",
      security: null,
      packages: [
        { name: "musl", from: "1.2.5-r0", to: "1.2.5-r4" },
        { name: "busybox" },
        { name: "busybox-binsh" },
        { name: "ca-certificates-bundle" },
      ],
    });
  });

  it("reads FreeBSD pkg", () => {
    const text = `@@MANAGER
pkg
@@ALL
The following 3 package(s) will be affected (of 0 checked):

Installed packages to be REMOVED:
\told-thing: 1.0

New packages to be INSTALLED:
\tnewlib: 2.1 [FreeBSD]

Installed packages to be UPGRADED:
\tcurl: 8.4.0 -> 8.5.0 [FreeBSD]

Number of packages to be upgraded: 1
@@CODE
0
@@END`;
    expect(parseCheck(text).packages).toEqual([
      { name: "newlib", from: null, to: "2.1" },
      { name: "curl", from: "8.4.0", to: "8.5.0" },
    ]);
  });

  it("says when there is no manager, or the system is one image", () => {
    expect(parseCheck("@@MANAGER\n\n@@SYSTEM\n\n@@END")).toMatchObject({
      manager: null,
      image: false,
    });
    expect(parseCheck("@@MANAGER\nimage\n@@END")).toMatchObject({
      manager: null,
      image: true,
    });
  });

  it("gives the manager's own reason when it failed", () => {
    const text = `@@MANAGER
apt
@@ALL
Reading package lists...
E: The package cache file is corrupted
@@CODE
100
@@END`;
    expect(parseCheck(text)).toMatchObject({
      packages: [],
      error: "E: The package cache file is corrupted",
    });
  });
});

describe("the reason an update failed", () => {
  it("takes the last line that names an error", () => {
    expect(failReason("Get:1 x\nE: No space left\nDone")).toBe(
      "E: No space left",
    );
    expect(failReason("one\ntwo")).toBe("two");
  });

  it("explains old signing keys on Arch", () => {
    expect(
      failReason("error: x (invalid or corrupted package (PGP signature))"),
    ).toContain("archlinux-keyring");
  });
});

describe("spotting a kernel", () => {
  it.each([
    "linux-image-6.8.0-31-generic",
    "linux-modules-6.8.0",
    "kernel.x86_64",
    "kernel-core.x86_64",
    "kernel-default",
    "linux",
    "linux-lts",
    "proxmox-kernel-6.8",
    "FreeBSD-kernel-generic",
  ])("%s is one", (name) => expect(isKernel(name)).toBe(true));

  it.each([
    "linux-firmware",
    "linux-libc-dev",
    "kernel-headers.x86_64",
    "bash",
  ])("%s is not", (name) => expect(isKernel(name)).toBe(false));
});
