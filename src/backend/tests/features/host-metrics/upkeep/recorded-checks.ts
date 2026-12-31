/** What the check script printed in real containers, cut to a few packages. */

export const debian = `@@MANAGER
apt

@@SYSTEM
debian

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@REFRESH

@@ALL
Reading package lists...
Building dependency tree...
Reading state information...
Calculating upgrade...
The following packages will be upgraded:
  apt base-files bash bsdutils debian-archive-keyring dpkg e2fsprogs
48 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.
Inst base-files [12.4+deb12u4] (12.4+deb12u15 Debian:12.15/oldstable [amd64])
Inst bash [5.2.15-2+b2] (5.2.15-2+b13 Debian:12.15/oldstable [amd64])
Inst bsdutils [1:2.38.1-5+b1] (1:2.38.1-5+deb12u4 Debian-Security:12/oldstable-security [amd64])
@@CODE
0

@@SECURITY
Reading package lists...
Building dependency tree...
Reading state information...
Calculating upgrade...
The following packages will be upgraded:
  apt bsdutils libapt-pkg6.0 libblkid1 libc-bin libc6 libgcrypt20 libgnutls30
29 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.
Inst bsdutils [1:2.38.1-5+b1] (1:2.38.1-5+deb12u4 Debian-Security:12/oldstable-security [amd64])
Inst login [1:4.13+dfsg1-1+b1] (1:4.13.1+dfsg1-0+deb12u1 Debian-Security:12/oldstable-security [amd64])
Inst perl-base [5.36.0-7+deb12u1] (5.36.0-7+deb12u4 Debian-Security:12/oldstable-security [amd64])
@@END
`;

export const ubuntu = `@@MANAGER
apt

@@SYSTEM
ubuntu

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@REFRESH

@@ALL
Reading package lists...
Building dependency tree...
Reading state information...
Calculating upgrade...
The following NEW packages will be installed:
  libdb5.3t64
The following packages will be upgraded:
  apt base-files bsdutils coreutils diffutils dpkg e2fsprogs gcc-14-base gpgv
67 upgraded, 1 newly installed, 0 to remove and 0 not upgraded.
Inst gcc-14-base [14-20240412-0ubuntu1] (14.2.0-4ubuntu2~24.04.2 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64]) [libstdc++6:amd64 libgcc-s1:amd64 ]
Inst libgcc-s1 [14-20240412-0ubuntu1] (14.2.0-4ubuntu2~24.04.2 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64]) [libstdc++6:amd64 ]
Inst libstdc++6 [14-20240412-0ubuntu1] (14.2.0-4ubuntu2~24.04.2 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
Inst libdb5.3t64 (5.3.28+dfsg2-7 Ubuntu:24.04/noble [amd64])
@@CODE
0

@@SECURITY
Reading package lists...
Building dependency tree...
Reading state information...
Calculating upgrade...
The following NEW packages will be installed:
  libdb5.3t64
The following packages will be upgraded:
  apt bsdutils coreutils diffutils dpkg gcc-14-base gpgv gzip libapt-pkg6.0t64
46 upgraded, 1 newly installed, 0 to remove and 0 not upgraded.
Inst bsdutils [1:2.39.3-9ubuntu6] (1:2.39.3-9ubuntu6.7 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
Inst coreutils [9.4-3ubuntu6] (9.4-3ubuntu6.3 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
Inst diffutils [1:3.10-1build1] (1:3.10-1ubuntu0.1 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
Inst libdb5.3t64 (5.3.28+dfsg2-7 Ubuntu:24.04/noble [amd64])
@@END
`;

export const rocky = `@@MANAGER
dnf

@@SYSTEM
rocky

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@ALL
alternatives.x86_64                    1.24-2.el9                         baseos
audit-libs.x86_64                      3.1.5-9.el9                        baseos
basesystem.noarch                      11-13.el9.0.1                      baseos
bash.x86_64                            5.1.8-9.el9                        baseos
binutils.x86_64                        2.35.2-72.el9                      baseos
@@CODE
100

@@SECURITY
binutils.x86_64                       2.35.2-72.el9                       baseos
binutils-gold.x86_64                  2.35.2-72.el9                       baseos
bzip2-libs.x86_64                     1.0.8-11.el9                        baseos
ca-certificates.noarch                2026.2.92_v9.0.319-90.3.el9_8       baseos
coreutils-single.x86_64               8.32-43.el9                         baseos
@@INSTALLED
alternatives.x86_64 1.24-1.el9
audit-libs.x86_64 3.0.7-104.el9
basesystem.noarch 11-13.el9
bash.x86_64 5.1.8-6.el9_1
binutils.x86_64 2.35.2-42.el9
@@END
`;

export const fedora = `@@MANAGER
dnf

@@SYSTEM
fedora

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@ALL
dnf5.x86_64                              5.2.18.0-3.fc42  updates
dnf5-plugins.x86_64                      5.2.18.0-3.fc42  updates
elfutils-default-yama-scope.noarch       0.195-1.fc42     updates
elfutils-libelf.x86_64                   0.195-1.fc42     updates
elfutils-libs.x86_64                     0.195-1.fc42     updates
@@CODE
100

@@SECURITY
krb5-libs.x86_64    1.21.3-7.fc42    updates
openssl-libs.x86_64 1:3.2.6-4.fc42   updates
rpm-sequoia.x86_64  1.10.2-2.fc42    updates
vim-data.noarch     2:9.2.390-1.fc42 updates
vim-minimal.x86_64  2:9.2.390-1.fc42 updates
@@INSTALLED
dnf5-plugins.x86_64 5.2.18.0-2.fc42
dnf5.x86_64 5.2.18.0-2.fc42
elfutils-default-yama-scope.noarch 0.194-1.fc42
elfutils-libelf.x86_64 0.194-1.fc42
elfutils-libs.x86_64 0.194-1.fc42
@@END
`;

export const centos7 = `@@MANAGER
yum

@@SYSTEM
centos

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@ALL
bash.x86_64                        4.2.46-35.el7_9                       updates
bind-license.noarch                32:9.11.4-26.P2.el7_9.16              updates
binutils.x86_64                    2.27-44.base.el7_9.1                  updates
ca-certificates.noarch             2023.2.60_v7.0.306-72.el7_9           updates
centos-release.x86_64              7-9.2009.2.el7.centos                 updates
@@CODE
100

@@SECURITY
@@INSTALLED
bash.x86_64 4.2.46-34.el7
bind-license.noarch 32:9.11.4-26.P2.el7
binutils.x86_64 2.27-44.base.el7
ca-certificates.noarch 2020.2.41-70.0.el7_8
centos-release.x86_64 7-9.2009.0.el7.centos
@@END
`;

export const leap = `@@MANAGER
zypper

@@SYSTEM
opensuse-leap

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@REFRESH

@@ALL
<?xml version='1.0'?>
<stream>
<install-summary download-size="1177620" space-usage-diff="-173925" space-usage-installed="1474116" space-usage-removed="1648041" packages-to-change="2" need-restart="0" need-reboot="0">
<to-upgrade>
<solvable type="package" name="curl" edition="8.14.1-150600.4.40.1" arch="x86_64" repository="repo-sle-update" edition-old="8.6.0-150600.4.21.1" arch-old="x86_64"></solvable>
<solvable type="package" name="libcurl4" edition="8.14.1-150600.4.40.1" arch="x86_64" repository="repo-sle-update" edition-old="8.6.0-150600.4.21.1" arch-old="x86_64"></solvable>
</to-upgrade>
</install-summary>
<fileconflict-summary></fileconflict-summary></stream>

@@CODE
0

@@SECURITY
<?xml version='1.0'?>
<stream>
<install-summary download-size="1177620" space-usage-diff="-173925" space-usage-installed="1474116" space-usage-removed="1648041" packages-to-change="2" need-restart="0" need-reboot="0">
<to-upgrade>
<solvable type="package" name="curl" edition="8.14.1-150600.4.40.1" arch="x86_64" repository="repo-sle-update" edition-old="8.6.0-150600.4.21.1" arch-old="x86_64"></solvable>
<solvable type="package" name="libcurl4" edition="8.14.1-150600.4.40.1" arch="x86_64" repository="repo-sle-update" edition-old="8.6.0-150600.4.21.1" arch-old="x86_64"></solvable>
</to-upgrade>
<to-install>
<solvable type="patch" name="openSUSE-SLE-15.6-2025-3198" edition="1" arch="noarch" repository="repo-sle-update"></solvable>
<solvable type="patch" name="openSUSE-SLE-15.6-2025-4236" edition="1" arch="noarch" repository="repo-sle-update"></solvable>
</to-install>
</install-summary>
<fileconflict-summary></fileconflict-summary></stream>

@@END
`;

export const tumbleweed = `@@MANAGER
zypper

@@SYSTEM
opensuse-tumbleweed

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@REFRESH

@@ALL
<?xml version='1.0'?>
<stream>
<install-summary download-size="2127421" space-usage-diff="4389546" space-usage-installed="5334242" space-usage-removed="944696" packages-to-change="12" need-restart="0" need-reboot="0">
<to-install>
<solvable type="package" name="krb5" edition="1.22.4-1.1" arch="x86_64" repository="repo-oss"></solvable>
<solvable type="package" name="libbrotlicommon1" edition="1.2.1-1.2" arch="x86_64" repository="repo-oss"></solvable>
<solvable type="package" name="libbrotlidec1" edition="1.2.1-1.2" arch="x86_64" repository="repo-oss"></solvable>
<solvable type="package" name="libcom_err2" edition="1.47.4-2.2" arch="x86_64" repository="repo-oss"></solvable>
</to-install>
<to-remove>
<solvable type="package" name="libcurl-mini4" edition="8.23.0-3.1" arch="x86_64" repository="@System"></solvable>
</to-remove>
</install-summary>
<fileconflict-summary></fileconflict-summary></stream>

@@CODE
0

@@END
`;

export const arch = `@@MANAGER
pacman

@@SYSTEM
arch

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@REFRESH

@@ALL
acl 2.3.2-1 -> 2.4.0-1
archlinux-keyring 20251012-1 -> 20261204-1
attr 2.5.2-1 -> 2.6.0-1
audit 4.0.5-1 -> 4.2.2-1
base 3-2 -> 3-4
@@CODE
0

@@END
`;

export const alpine = `@@MANAGER
apk

@@SYSTEM
alpine

@@BOOT
00000000-1111-2222-3333-444444444444

@@WAIT

@@REFRESH

@@ALL
WARNING: This simulation is not reliable as apk-tools upgrade is available.
(1/10) Upgrading musl (1.2.5-r0 -> 1.2.5-r4)
(2/10) Upgrading busybox (1.36.1-r28 -> 1.36.1-r31)
(3/10) Upgrading busybox-binsh (1.36.1-r28 -> 1.36.1-r31)
(4/10) Upgrading ca-certificates-bundle (20240226-r0 -> 20261020-r0)
@@CODE
0

@@END
`;
