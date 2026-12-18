<div align="center">

<img src="./public/icon.svg" width="96" height="96" alt="Termix logo" />

<h1>Termix</h1>

<p>Connect to and look after your own servers from web, desktop and phone.</p>

</div>

Termix is a free, open source and self-hosted alternative to Termius. Add a host once, then open a terminal, move files, use its desktop, check its containers and see how it is doing, from a browser, the desktop app or your phone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/app-dark.png" />
  <img src="./.github/readme/app-light.png" width="720" alt="Termix with a terminal on web-01 and db-01 side by side" />
</picture>

## Install

```sh
docker run -d --name termix --restart unless-stopped -p 8080:8080 -v termix-data:/app/data ghcr.io/termix-ssh/termix:latest
```

Then open http://localhost:8080 and make the first account, which is the admin. Compose, the desktop apps and the phone apps are in the [install docs](https://docs.termix.site/install). You can also try the [demo](https://demo.termix.site/) with any username and password.

If you run Termix on the network it looks after, an outage takes it down with everything else. The docs have a guide for a VPS at [GINERNET](https://docs.termix.site/install/ginernet), who sponsor Termix.

## What is in it

- SSH terminal with split screen, snippets, macros, history and typing to many hosts at once
- Files over SFTP, FTP, WebDAV and SMB, with an editor
- Remote desktop over RDP, VNC and Telnet in the browser
- Docker containers, images, volumes, networks and stacks
- SSH tunnels, host stats, online status and alerts
- Saved credentials and keys, and sharing hosts with users and roles
- Sign in with a password, a passkey, SSO (OpenID Connect, SAML, GitHub, Google) and two-step codes
- Import from SSH config, Termius, MobaXterm, PuTTY, SecureCRT and mRemoteNG, and backups to S3
- Sync between the desktop app and one or more servers, with an offline copy
- A dashboard you can arrange, Dark and Light, and about 30 languages
- SQLite, PostgreSQL or MySQL

## What Termix is for

One person looks after Termix, so it stays small on purpose. What is listed above is built in and kept working, and new versions don't take things away or make you redo your setup. Termix will not grow into firewalls, DNS, backups, Kubernetes or AI. Small improvements to what is here are welcome, and big new features belong in a plugin. [GOALS.md](GOALS.md) has the details and the questions a feature has to pass.

A stable version comes out once a month after at least a week of beta. Security fixes ship any day.

## Plugins

There are no official plugins any more, but anyone can write one from the [plugin template](https://github.com/Termix-SSH/Termix-Plugin-Template). Admins install them from the Plugins page, and the ones other people made are in the [community registry](https://github.com/Termix-SSH/Termix-Registry).

## Links

- [Docs](https://docs.termix.site/)
- [Report a bug or suggest a small change](https://github.com/Termix-SSH/Termix/issues/new/choose)
- [Discord](https://discord.gg/jVQGdvHDrf) for questions, and [YouTube](https://www.youtube.com/@TermixSSH/videos) for update videos
- [Contributing](CONTRIBUTING.md) and [security reports](https://github.com/Termix-SSH/.github/blob/main/SECURITY.md)
- [Donate](https://donate.termix.site/). Termix has no paid plans, and donations pay for servers, domains and time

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

## License

Apache License 2.0. See [LICENSE](LICENSE).
