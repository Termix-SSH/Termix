FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssh-server sudo libpam-pwquality cracklib-runtime procps passwd && rm -rf /var/lib/apt/lists/*
COPY setup.sh /setup.sh
RUN sh /setup.sh
CMD ["/usr/sbin/sshd", "-D", "-e"]
