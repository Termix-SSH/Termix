FROM alpine:3
RUN apk add --no-cache openssh-server sudo busybox-suid
COPY setup.sh /setup.sh
RUN sh /setup.sh
CMD ["/usr/sbin/sshd", "-D", "-e"]
