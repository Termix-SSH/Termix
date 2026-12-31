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

- SSH terminal with tabs, split screen, snippets, macros, history and typing to many hosts at once
- File manager over SFTP, FTP, WebDAV and SMB, with an editor, search and copies from one server to another
- Remote desktop over RDP, VNC, RustDesk, Moonlight and Telnet right in the browser
- Docker and Podman containers, images, volumes, networks and compose stacks
- SSH tunnels for ports and Unix sockets
- Live stats, history, processes and online status for Linux, Windows, macOS and FreeBSD hosts
- Alerts by email, chat, webhook, phone or browser push
- Sharing with users and roles, sign in with SSO (with your profile picture), LDAP, passkeys and two step codes, and an audit log
- Encrypted passwords and keys, or logins read from a password manager when you connect
- Desktop apps for Windows, macOS and Linux, phone apps for iOS and Android, and sync between them
- 41 languages, dark and light looks and your own themes

<details>
<summary>Show every feature</summary>

### Hosts

- Folders, smart folders that fill themselves, tags, colors, notes and your own fields
- Templates that start a new host with the setup of another
- A Be careful mark for hosts and folders, so you see which machine you are on and get asked before risky actions
- Edit, move, tag or share many hosts at once, and host defaults for the server, a folder or yourself
- Jump hosts, SOCKS and HTTP proxies, and port knocking
- Quick connect to a server without saving it
- Import from SSH config, Termius, MobaXterm, PuTTY, SecureCRT, mRemoteNG, Royal TS, Remmina, Tabby, Asbru, Apache Guacamole, Nexterm, XPipe, Active Directory, CSV and .rdp files, and export to an SSH config
- Hosts from Proxmox VE, AWS, Azure, Google Cloud, DigitalOcean, Hetzner, Linode, Vultr, Oracle Cloud, Scaleway, UpCloud, Tailscale and Headscale, kept in sync
- A network scan that finds SSH, RDP and VNC machines and adds the ones you pick
- A connection check that says in plain words why a host can't be reached
- Wake-on-LAN from the menu or before connecting, also through another host
- Start, stop and open the console of Proxmox VE guests
- Share a host by QR code or link, without its password
- A trash for deleted hosts and credentials, and a clear choice when two people edit the same one

### Terminal

- Marks for each command with its exit code and run time, and a notice when a long one ends
- A command box for longer commands, and the time beside the output if you want it
- Watch rules, your own highlights, autocomplete, links and pictures in the terminal
- Snippets with folders, variables, version history, runs on many hosts and schedules
- Command history across all hosts that you can search, pause and clean
- tmux, Mosh, Zmodem, X11 programs and SSH agent forwarding that asks first
- Tabs you can reopen, group, color and move into their own window
- Workspaces that save your open tabs and splits under a name and open them again
- Local shells in the desktop app, with PowerShell, WSL, Git Bash and your own
- Serial console to routers, switches and boards plugged into your computer
- Color schemes from iTerm2, Windows Terminal and Alacritty, fonts and ligatures

### Files

- Search by name or inside files, follow a growing log, and view big and binary files in hex
- Permissions and owners for whole folders, links, checksums, archives, bookmarks and a trash
- Uploads and copies that resume, with a speed limit
- Folder sync between your computer and a host in the desktop app

### Remote desktop and web pages

- RDP with sound, microphone, drives, several monitors, copied pictures and files, H.264 and RD Gateway
- Clipboard, screenshots and an on screen keyboard for special keys
- Web pages of your hosts, like a router, NAS or iDRAC, in a tab through SSH

### Docker

- Logs, live stats, a console, details and disk use
- Files inside containers, volumes and images
- Create containers from a form, update them and go back to the previous image
- Stacks from a compose file or a Git repo, with older versions kept, and logins for private registries

### Stats and alerts

- CPU, memory, disks, network, GPU, temperature, ports, firewall, logins and waiting updates
- Install waiting updates, restart and shut down, on one or many hosts
- Health checks, charts that compare hosts, CSV export and online history with outages
- Alert rules with maintenance windows, quiet hours, repeats until read and daily or weekly summaries
- Alerts for failed logins, changed host keys and full disks
- Warnings before a web page certificate or an SSH certificate runs out

### Sessions

- Recording for terminals, serial and remote desktops, with a searchable player, notes and export to text, asciicast or video
- Live sharing by link or with a user, to watch or to control
- Sessions that keep running in the background and open again later

### Credentials and logins to hosts

- Saved passwords, keys and certificates, a key and password generator, and a test against a host
- A saved login can hold just a user name, so the password is asked when you connect
- Change a password or key on many hosts at once, with the old login kept until the new one works
- Warnings for weak keys and reused passwords, and reminders to change them
- Logins read from 1Password, Bitwarden, Vaultwarden, KeePass, HashiCorp Vault, OpenBao, Infisical, AWS, Azure or Google Cloud
- SSH certificates from Vault, OpenBao and step-ca, plus Tailscale SSH, OPKSSH and Warpgate
- A list of trusted server keys, with known_hosts import and export

### Users and security

- OpenID Connect, SAML, GitHub, Google, LDAP and Active Directory, with roles from groups
- Passkeys, authenticator codes, backup codes and rules for who needs them
- Roles, permissions, invites, password rules, idle sign out and password reset by email
- Sign in history, and an audit log you can filter, export and send to an HTTP collector
- API keys with an end date and allowed addresses, and address limits for the whole server
- Risky admin changes that can wait for a set time, with a list to approve or cancel them

### Desktop, web and phone

- A desktop app lock with a PIN, Touch ID or Windows Hello
- ssh, rdp and vnc links, .rdp files, a global terminal shortcut, start at login and the tray
- An offline copy of your hosts that syncs with one or more servers
- Installs as a web app on a phone or tablet, with push alerts
- A dashboard you can arrange, with widgets for links, notes, weather, feeds and more
- One search for hosts, pages, settings, snippets and docs
- Works with the keyboard alone, screen readers and high contrast, and reads right to left in Arabic and Hebrew

### Running the server

- SQLite, PostgreSQL or MySQL, and a command to move from one to another
- Encrypted full backups by hand or on a schedule, copied to S3 and restored from the first screen
- HTTPS certificates from Let's Encrypt or your own authority, renewed on their own
- Prometheus metrics, disk warnings and a diagnostics report
- An API with docs, and community plugins

</details>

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
- [Report bugs or request features](https://github.com/Termix-SSH/Termix/issues/new/choose)
- [Discord](https://discord.gg/jVQGdvHDrf) for questions and [YouTube](https://www.youtube.com/@TermixSSH/videos) for update videos
- [Security reports](https://github.com/Termix-SSH/.github/blob/main/SECURITY.md)
- [Donate](https://donate.termix.site/). Termix has no paid plans, donations pay for servers, domains and dev time

<br />

## License

Apache License 2.0. See [LICENSE](LICENSE).
