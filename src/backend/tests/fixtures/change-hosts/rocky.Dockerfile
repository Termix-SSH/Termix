FROM rockylinux/rockylinux:9-minimal
RUN microdnf install -y openssh-server sudo passwd procps-ng policycoreutils util-linux && microdnf clean all
COPY setup.sh /setup.sh
RUN sh /setup.sh
CMD ["/usr/sbin/sshd", "-D", "-e"]
