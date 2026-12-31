# An SSH host with some files, for the accessibility walk.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssh-server procps iproute2 \
  && rm -rf /var/lib/apt/lists/* \
  && useradd -m -s /bin/bash walk \
  && echo walk:fixture-pass | chpasswd \
  && mkdir -p /run/sshd /home/walk/projects/site \
  && echo "hello" > /home/walk/notes.txt \
  && echo "<h1>Site</h1>" > /home/walk/projects/site/index.html \
  && chown -R walk:walk /home/walk
CMD ["/usr/sbin/sshd", "-D", "-e", "-p", "22", "-p", "2222", "-o", "PerSourcePenalties=no"]
