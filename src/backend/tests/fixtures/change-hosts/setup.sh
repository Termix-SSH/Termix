#!/bin/sh
# Throwaway accounts for the tests that change logins on real hosts.
set -e
ssh-keygen -A
mkdir -p /run/sshd
for u in plain boss nopw; do
  if command -v useradd >/dev/null 2>&1; then useradd -m -s /bin/sh $u; else adduser -D -s /bin/sh $u; fi
  echo "$u:Old-Pass-1x" | chpasswd
done
echo "root:Old-Pass-1x" | chpasswd
mkdir -p /etc/sudoers.d
printf 'boss ALL=(ALL) ALL\nnopw ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/test
chmod 440 /etc/sudoers.d/test
rm -f /etc/ssh/sshd_config.d/*
cat > /etc/ssh/sshd_config <<'C'
PermitRootLogin yes
PasswordAuthentication yes
PubkeyAuthentication yes
AuthorizedKeysFile .ssh/authorized_keys
MaxStartups 100
C
if [ -d /etc/pam.d ] && ls /etc/pam.d/sshd >/dev/null 2>&1; then echo 'UsePAM yes' >> /etc/ssh/sshd_config; fi
# Newer servers shut an address out after a few wrong logins, which is what
# these tests do all the time.
echo 'PerSourcePenalties no' > /tmp/try
if /usr/sbin/sshd -t -f /tmp/try 2>/dev/null; then cat /tmp/try >> /etc/ssh/sshd_config; fi
rm -f /tmp/try
