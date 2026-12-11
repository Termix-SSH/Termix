# Goals

Connect to and look after your own servers from web, desktop and phone.

Termix is for people who run their own servers and want one self-hosted place to reach them. You add a host once,
then open a terminal, move files, use its desktop, check its containers and see if it is healthy. It should stay small
enough that one person can maintain it, and fast enough to leave open all day.

## What is in core

Hosts, credentials, users and sharing. The SSH terminal with snippets, the file manager (SFTP, FTP, WebDAV, SMB),
remote desktop (RDP, VNC, Telnet), Docker, tunnels, host metrics and status, alerts, sync, import and export, SSO,
two-step login and passkeys, and a dashboard. One look, in dark and light.

Everything else is a community plugin.

## What Termix will not do

There are no new official plugins. Termix does not grow into new areas like firewalls, DNS, backups, Kubernetes or AI.
Those are welcome as community plugins in the registry.

## Order of importance

1. Do not break people who already use it.
2. Security.
3. Simplicity.
4. Speed.
5. Features.

When two ways work, pick the one with less code.

## Before adding a feature

Ask these five questions. It needs a yes to the first four and a no to the last.

1. Does it help you connect to or look after a server?
2. Would most users use it?
3. Can one person maintain it?
4. Does the app stay as fast?
5. Could it be a community plugin instead?

## Feature requests stay small

A small request improves something Termix already does: an option, a column, a shortcut, or a fix to how a screen
works. These are welcome.

A large request is a new page or tool, a new protocol, an integration with another product, a new background service,
or a rework of a whole screen. Large ones have to be community plugins. Requests and pull requests for them are closed.

## No more breaking changes

An update never removes something people rely on and never makes you do a setup step before the app works again.

## Releases

One stable release a month. Each one is a beta for at least 7 days first. Security fixes can ship any day.
