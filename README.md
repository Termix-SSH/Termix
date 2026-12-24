<div align="center">

<img src="./public/icon.svg" width="120" height="120" alt="Termix Logo" />

<h1>Termix</h1>

<p>Connect to and manage your servers from web, desktop and phone</p>

<p>
  <img src="https://img.shields.io/github/stars/Termix-SSH/Termix?style=flat&label=Stars&color=3574f0&labelColor=1a1a1a" />
  <img src="https://img.shields.io/github/forks/Termix-SSH/Termix?style=flat&label=Forks&color=3574f0&labelColor=1a1a1a" />
  <img src="https://img.shields.io/github/v/release/Termix-SSH/Termix?style=flat&label=Release&color=3574f0&labelColor=1a1a1a&v=1" />
  <a href="https://discord.gg/jVQGdvHDrf"><img alt="Discord" src="https://img.shields.io/discord/1347374268253470720?color=3574f0&labelColor=1a1a1a" /></a>
  <a href="https://donate.termix.site/"><img alt="Donate" src="https://img.shields.io/badge/Donate-Support%20Termix-3574f0?style=flat&labelColor=1a1a1a" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/Termix-SSH/Termix"><img alt="OpenSSF Scorecard" src="https://img.shields.io/ossf-scorecard/github.com/Termix-SSH/Termix?label=OpenSSF%20Scorecard&style=flat&color=3574f0&labelColor=1a1a1a" /></a>
  <a href="https://www.bestpractices.dev/projects/16663"><img alt="OpenSSF Best Practices" src="https://img.shields.io/cii/level/16663?label=OpenSSF%20Best%20Practices&style=flat&color=3574f0&labelColor=1a1a1a" /></a>
</p>

<p>
  <a href="https://demo.termix.site/"><img alt="Try the demo" src="https://img.shields.io/badge/Try%20the%20demo-3574f0?style=for-the-badge&labelColor=1a1a1a" /></a>
</p>

<p>
  <a href="https://donate.termix.site/"><img alt="Donations this month" src="https://img.shields.io/badge/dynamic/json?style=for-the-badge&label=Donations%20this%20month&query=%24.fiatTotal&prefix=%24&url=https%3A%2F%2Ftermix.site%2Fdonation-snapshot.json&color=3574f0&labelColor=1a1a1a" /></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/app-dark.png" />
  <img src="./.github/readme/app-light.png" width="720" alt="Termix with a terminal on web-01 and db-01 side by side" />
</picture>

</div>

<br />

## Overview

Termix is a free and open source server management app you host yourself. Think Termius, but it runs on your own server and costs nothing. You save your servers once and then do everything from one place:

- SSH into them, split the screen, and run the same command on a bunch of hosts at once
- Browse, edit and move files, even straight from one server to another
- Open remote desktop sessions over RDP, VNC, RustDesk or Moonlight right in the browser
- Manage Docker containers and compose stacks
- Set up SSH tunnels and keep an eye on CPU, memory and disk, with alerts when something goes down
- Share hosts with your team, with users, roles and SSO

Your passwords and keys are stored encrypted on your server. You can use it from any browser, the desktop app on Windows, macOS and Linux, or the iOS and Android app.

<br />

## Install

The quickest way is Docker:

```sh
docker run -d --name termix --restart unless-stopped -p 8080:8080 -v termix-data:/app/data ghcr.io/termix-ssh/termix:latest
```

Or with Docker Compose:

```yaml
services:
  termix:
    image: ghcr.io/termix-ssh/termix:latest
    container_name: termix
    restart: unless-stopped
    ports:
      - "8080:8080"
    volumes:
      - termix-data:/app/data
    environment:
      PORT: "8080"

volumes:
  termix-data:
    driver: local
```

Then open http://localhost:8080 and make the first account. That account is the admin.

There are also desktop apps for Windows, Linux and macOS, and phone apps for iOS and Android. Those, plus Kubernetes, Proxmox and building from source, are all in the [install docs](https://docs.termix.site/install).

If Termix runs on the same network it manages, an outage takes it down right when you need it. A VPS gets around that. [GINERNET](https://docs.termix.site/install/ginernet) sponsors Termix and the docs have a setup guide for their VPS.

<br />

## Features

- Hosts in folders and smart folders with tags and your own fields, edited many at once and shared to another device by QR code
- A trash for deleted hosts and credentials, and a clear choice when two people edit the same one
- SSH terminal with split screen, snippets with version history and scheduled runs, macros, history, your own highlights and typing to many hosts at once
- Marks for each command with its exit code, and a notification when a long one ends
- Tabs you can reopen, group, color by host and move into their own window
- Local shells in the desktop app, with PowerShell, WSL, Git Bash and your own
- A desktop app lock with a PIN, Touch ID or Windows Hello, and ssh, rdp and vnc links and .rdp files that open in it
- Desktop notifications for alerts, start at login, pinned and recent hosts in the jump list or Dock menu, and a global terminal shortcut
- Installs as a web app on a phone or tablet, with icon shortcuts, keep screen on and its own page when the server is down
- File manager over SFTP, FTP, WebDAV and SMB, with an editor, a hex view, search by name or inside files, log following, links, checksums, folder permissions, resumable uploads, and folder sync in the desktop app
- Remote desktop over RDP, VNC, RustDesk, Moonlight and Telnet right in the browser, also through an RD Gateway, with several monitors and copied pictures and files for RDP
- Web pages of your hosts, like a router, NAS or iDRAC, in a tab through SSH
- Serial console to routers, switches and boards plugged into your computer
- Docker and Podman: containers, images, volumes, networks, stacks also from Git, and the files inside them
- SSH tunnels for ports and Unix sockets, host stats and online status
- Alerts by email, chat, webhook, phone or browser push, with maintenance windows, quiet hours, repeats until read and daily or weekly summaries
- Online history per host, CSV export and charts that compare hosts
- Wake-on-LAN from a host's menu or before connecting, also through another host
- Saved credentials and keys, Tailscale SSH, OPKSSH, Warpgate and SSH certificate (Vault, OpenBao, step-ca) logins, and sharing hosts with users and roles
- A password generator, weak key and reused password warnings, and reminders to change secrets
- A password or key changed on many hosts at once, with the old login kept until the new one works
- Logins read from 1Password, Bitwarden, KeePass, HashiCorp Vault, OpenBao, Infisical, AWS, Azure or Google Cloud when you connect
- Sign in with a password, a passkey, SSO (OpenID Connect, SAML, GitHub, Google), LDAP or Active Directory, and two step codes, with rules for passwords, idle time and two-step login, password reset by email and a sign in history
- An audit log you can filter, export and send to a SIEM
- A list of trusted server keys with known_hosts import and export, and what each open SSH connection uses
- Session recording for terminals, serial and remote desktops, with a searchable player and export to text, asciicast or video
- Live session sharing by link or with a user, to watch or to control
- Proxmox VE guests imported as hosts and kept in sync, with start, stop and console
- Hosts imported from AWS, Azure, Google Cloud, Hetzner, DigitalOcean and other clouds and kept in sync
- Tailscale and Headscale devices imported as hosts and kept in sync
- A network scan that finds SSH, RDP and VNC machines, from the server or through a host, and adds them
- Import from SSH config, Termius, MobaXterm, PuTTY, SecureCRT, mRemoteNG, Royal TS, Remmina, Tabby, Asbru and .rdp files, export to an SSH config, and host backups to S3
- The whole server backed up to one encrypted file, by hand or on a schedule, copied to S3 and restored from the first screen
- HTTPS certificates from Let's Encrypt for a domain or IP address, renewed on their own
- Sync between the desktop app and one or more servers, with an offline copy
- A dashboard you can arrange, dark, light and community themes, color schemes from other terminals, and about 30 languages (Arabic and Hebrew read right to left)
- Works with the keyboard alone, screen readers and high contrast
- SQLite, PostgreSQL or MySQL, and a command to move a server from one to another
- Low disk warnings and a Prometheus metrics page for the server itself

<br />

## Plugins

Plugins are made by community members and let you add stuff Termix doesn't have built in. Admins can install them from the Plugins page.

Want to make one? Start with the [plugin template](https://github.com/Termix-SSH/Termix-Plugin-Template) and the [plugin docs](https://docs.termix.site/develop). When it's ready, [submit it](https://docs.termix.site/develop/community-registry) to the [community registry](https://github.com/Termix-SSH/Termix-Registry) so other people can find it.

<br />

## Sponsors

For a paid sponsor spot, email [mail@termix.site](mailto:mail@termix.site).

<!-- SPONSORS:START -->

<div align="center">

<br />

<a href="https://www.blacksmith.sh/">
  <img src="https://termix.site/img/sponsors/blacksmith.svg" height="40" alt="Blacksmith" />
</a>
&nbsp;&nbsp;&nbsp;
<a href="https://www.cloudflare.com/">
  <img src="https://termix.site/img/sponsors/cloudflare.png" height="40" alt="Cloudflare" />
</a>
&nbsp;&nbsp;&nbsp;
<a href="https://akamai.com/">
  <img src="https://termix.site/img/sponsors/akamai.svg" height="40" alt="Akamai" />
</a>
&nbsp;&nbsp;&nbsp;
<a href="https://aws.amazon.com/">
  <img src="https://termix.site/img/sponsors/aws.png" height="40" alt="AWS" />
</a>
&nbsp;&nbsp;&nbsp;
<a href="https://rackgenius.com/">
  <img src="https://termix.site/img/sponsors/rackgenius.png" height="40" alt="Rack Genius" />
</a>
&nbsp;&nbsp;&nbsp;
<a href="https://ginernet.com/">
  <img src="https://termix.site/img/sponsors/ginernet.png" height="40" alt="Ginernet" />
</a>
&nbsp;&nbsp;&nbsp;
<a href="https://www.hetzner.com/?mtm_campaign=termix&mtm_medium=referral&mtm_content=sponsoring_link">
  <img src="https://termix.site/img/sponsors/hetzner.png" height="40" alt="Hetzner" />
</a>
&nbsp;&nbsp;&nbsp;
<a href="https://emberswan.com/">
  <img src="https://termix.site/img/sponsors/emberswan.png" height="40" alt="Ember Swan" />
</a>

</div>

<!-- SPONSORS:END -->

<br />

## Support

- [Docs](https://docs.termix.site/)
- [Report bugs or ideas](https://github.com/Termix-SSH/Termix/issues/new/choose)
- [Discord](https://discord.gg/jVQGdvHDrf) for questions and [YouTube](https://www.youtube.com/@TermixSSH/videos) for update videos
- [Security reports](https://github.com/Termix-SSH/.github/blob/main/SECURITY.md)
- [Donate](https://donate.termix.site/). Termix has no paid plans, donations pay for servers, domains and dev time

<br />

## License

Apache License 2.0. See [LICENSE](LICENSE).
