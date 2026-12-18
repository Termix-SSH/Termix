# Termix plugin guide

SDK 2.14.0 | Plugin API 2.9.0

This guide is for anyone, person or AI coding tool, building a Termix plugin. It ships inside
`@termix-ssh/plugin-sdk`, so the copy in your `node_modules` always matches the SDK you have installed.
Run `npm update @termix-ssh/plugin-sdk` to get the newest one.

If this guide and the SDK's TypeScript types disagree, the types are right. They live next to this file
in `dist/*.d.ts`. The long form of everything here is at https://docs.termix.site/develop, and the raw
Markdown of each page is at
`https://raw.githubusercontent.com/Termix-SSH/Docs/main/develop/<page>.md` (for example
`develop/backend.md`), which is easier for tools to read than the site.

## What a plugin is

Termix connects to and looks after your own servers from web, desktop and phone. The terminal, files,
remote desktop, Docker and the other main features are built in. Plugins add anything else, and are built with
this SDK.

A plugin is:

- `manifest.json`: what it is, what it adds and what it may do. Termix reads it without running any code.
- A backend, `src/backend/index.ts`, run inside the Termix server process. It exports `activate(ctx)`.
- A frontend, `src/frontend/index.tsx`, run in the browser in the same page as Termix. It exports
  `activate(app)`.

There is no sandbox. Capabilities make a plugin honest and easy to audit, but code runs with the server's
rights. Write it as if an admin will read every line, because reviewers do.

## Hard rules

Break one of these and the plugin fails to load, fails validation or gets rejected in review.

1. Import only `@termix-ssh/plugin-sdk/*`, your own files and npm packages. Never import Termix's own code.
2. Create everything inside `activate`. No servers, timers, sockets or connections at the top of a module.
   Disable then enable runs `activate` again on the same module, and it must work without a restart.
3. Clean up what you make yourself with `ctx.disposables.add(fn)` (backend) or `app.onDispose(fn)`
   (frontend). Things made through `ctx` and `app` are cleaned up for you.
4. Never call `process.exit` or touch signals.
5. Never open your own SSH connection. Use `ctx.ssh` so jump hosts, proxies, host keys, every auth type and
   sharing work the way the user set them up.
6. Outbound HTTP goes through `ctx.fetch` (needs `network:outbound`), not a raw `fetch` or axios. A socket you
   open yourself (net, tls, dgram, http.request) to an address a user typed goes through `resolveTarget()` from
   `@termix-ssh/plugin-sdk/net-guard` (Termix 26.11.2+), and you connect to the address it returns. Fill
   `allowPrivateHosts` from an admin setting or a saved device address, never from the request or the URL itself.
   Values in shell scripts go through `shellQuote()` or base64 on stdin, and secrets never go in argv.
7. Ask for the fewest capabilities you can. A call that needs one you didn't list throws
   `PluginCapabilityError`.
8. Never take a user id from a request body or a service caller. Use `ctx.currentActor()`.
9. Check permissions on the backend. Frontend checks only hide UI.
10. Call `await ctx.db.persist()` after every database write. On SQLite a write without it can be lost on
    restart.
11. Never use `.returning()` in a query. MySQL doesn't have it. Read a new row back by a key you chose.
12. Never edit a migration that has shipped. Termix checks a checksum and refuses to start the plugin. Add a
    new one.
13. Never index a `text()` or `json()` column. Use `varchar(n)` for anything you index.
14. Never hard code UI text. Every string goes in `locales/en.json` and is read with `t()`.
15. The plugin `id` never changes once released. It names your tables, routes and permissions.
16. The version in `manifest.json`, `package.json` and the newest `CHANGELOG.md` section must match.
17. Put an `@openapi` JSDoc block above every route.
18. No obfuscated or minified source, and no code downloaded and run at runtime.
19. No tracking, telemetry or network calls the user didn't ask for. If you need one, make it off by
    default and explain it in your docs.

## Project layout

```
manifest.json            what the plugin is, adds and may do
authz.json               who may call each route and socket, checked in CI
package.json             npm scripts and dependencies
CHANGELOG.md             release notes, one section per version
README.md                the repo front page
AGENTS.md                notes for AI tools working on this plugin
docs/index.md            the plugin's docs page (more pages next to it)
src/backend/index.ts     activate(ctx), runs in the Termix server
src/backend/tables.ts    table definitions, exports `tables`
src/backend/routes.ts    HTTP routes
src/frontend/index.tsx   activate(app), runs in the browser
locales/en.json          every string the plugin shows
locales/translated/      other languages, like de_DE.json (optional)
migrations/              sqlite/, postgres/, mysql/ and snapshot.json, made by npm run migrations
tests/backend/           backend tests (Node)
tests/frontend/          frontend tests (jsdom)
vitest.config.ts         uses the SDK preset
.github/workflows/       ci.yml and release.yml, calling shared workflows in Termix-Registry
dist/                    build output, never commit it
```

## Commands

```bash
npm install
npm run build        # termix-plugin build: dist/backend.js, dist/frontend.js, CSS, openapi.json
npm test             # termix-plugin test: Vitest
npm run typecheck    # tsc
npm run validate     # termix-plugin validate: manifest, files, migrations, changelog, docs
npm run migrations   # termix-plugin migrations: write migrations after changing tables.ts
npm run pack         # termix-plugin pack: write <id>-<version>.tmxplug (with LICENSE and NOTICE)
npm run format       # Prettier
npm run format:check
```

## Done checklist

Before you call a change finished:

- [ ] `npm test` passes
- [ ] `npm run typecheck` passes
- [ ] `npm run validate` passes with no warnings you can fix
- [ ] `npm run build` passes
- [ ] `npm run format:check` passes
- [ ] `npx termix-plugin migrations --check` passes (you ran `npm run migrations` after changing tables)
- [ ] New strings are in `locales/en.json`, and `plugin.name` / `plugin.description` match the manifest
- [ ] New routes have an `@openapi` block and a test, including without the permission
- [ ] New routes and sockets have an entry in `authz.json` (CI fails without one)
- [ ] New env vars are listed in `env` in the manifest
- [ ] `docs/` and the "About this plugin" section of `AGENTS.md` still match what the plugin does
- [ ] User facing changes are in `CHANGELOG.md` under the version they will ship in

## Manifest

```json
{
  "$schema": "./node_modules/@termix-ssh/plugin-sdk/schema/manifest.schema.json",
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "description": "Says hello and keeps a few notes.",
  "author": { "name": "You", "url": "https://example.com" },
  "license": "Apache-2.0",
  "repository": "https://github.com/you/termix-plugin-hello",
  "docs": "https://github.com/you/termix-plugin-hello/tree/main/docs",
  "category": "Productivity",
  "icon": "Hand",
  "features": ["A tab from the sidebar", "Notes per user"],
  "engine": { "termix": ">=26.10.0", "api": "^1.2" },
  "capabilities": ["db:own", "network:serve", "ui:surface"],
  "env": [],
  "contributes": {
    "tabs": [
      {
        "id": "hello",
        "titleKey": "tab.title",
        "icon": "Hand",
        "openFrom": ["rail"]
      }
    ],
    "permissions": [
      {
        "name": "use",
        "titleKey": "permissions.use.title",
        "descriptionKey": "permissions.use.description",
        "defaultRoles": ["admin", "user"]
      }
    ]
  },
  "locales": "locales",
  "platforms": ["linux", "win32", "darwin"]
}
```

Unknown fields are refused at every level, so a typo fails validation. The schema at
`node_modules/@termix-ssh/plugin-sdk/schema/manifest.schema.json` has every field.

| Field                                  | Notes                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `id`                                   | Lowercase, starts with a letter, 2 to 40 characters, letters, numbers and dashes. Can't be an official plugin's id. |
| `version`                              | Semver. Betas are `X.Y.Z-beta.N`.                                                                                   |
| `category`                             | One of: Terminal, Files & Transfer, Infrastructure, Monitoring, Networking, Access & Security, Productivity.        |
| `icon`                                 | A [Lucide](https://lucide.dev/icons/) icon name, like `Hand`.                                                       |
| `features`                             | Up to 20 short lines shown on the plugin's page.                                                                    |
| `docs`                                 | An https link to your docs.                                                                                         |
| `engine.termix`                        | Termix versions you work with, like `>=26.10.0`. Older Termix builds don't list a release they can't run.           |
| `engine.api`                           | Plugin API range, like `^1.2`. A major bump of the API is breaking.                                                 |
| `capabilities`                         | What your code may do. See the reference at the end.                                                                |
| `dependencies`, `optionalDependencies` | Other plugins, `{ "snippets": "^1.0.0" }`. You must keep working without optional ones.                             |
| `provides`, `requires`                 | Services you offer and use.                                                                                         |
| `env`                                  | Every environment variable your backend reads. `validate` warns about unlisted `process.env.X`. Prefer settings.    |
| `desktop`                              | `mirror` (default), `local` or `server`: how a linked desktop app treats the plugin.                                |
| `nativeDependencies`                   | npm packages with `.node` bindings. Avoid them: community plugins can't count on them.                              |

`contributes` holds `tabs`, `panels`, `dashboardCards`, `actions`, `actionSlots`, `permissions`,
`settings`, `protocols`, `auth`, `syncEntities`, `keybindingActions`, `http`, `guest`, `guestViews`,
`uiPresets`, `uses`, `layouts`, `themes` and `mobile`. Frontend `register*` calls need their ids declared here first.

### Mobile app

`contributes.mobile` says how the plugin shows in the Termix mobile app. Leave it out and the app treats the
plugin as having nothing to show (official plugins are mapped by the app itself).

```json
"mobile": { "mode": "webview", "views": ["hello"], "sizes": ["phone", "tablet"] }
```

| Field     | Notes                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`    | `webview` (the app shows your UI from the server), `native` (the app has its own screens) or `none`.                                              |
| `entry`   | `webview` only. A bundle made for the app, like `dist/mobile.js`, next to `frontend.js`. Unset: your normal frontend runs in a phone sized frame. |
| `sizes`   | `webview` only. `phone`, `tablet` or both (the default).                                                                                          |
| `views`   | `webview` only. Ids from your `tabs`, `panels` or `dashboardCards` the app offers. Default: every tab.                                            |
| `feature` | `native` only. The app feature that stands in for the plugin. Default: the plugin id.                                                             |
| `note`    | A locale key or plain text the app shows next to the plugin.                                                                                      |

`build` makes `entry` from `src/mobile/index.tsx`, and it shares `frontend.css`.

How a `webview` plugin runs in the app:

- Only your plugin loads, with the same app object, SDK hooks and `/ui` kit as the web app. Each view opens
  on its own screen: a tab with `host-context-menu` in `openFrom` opens from a host, the rest from the app's
  plugin list.
- Every request and socket goes through the app, which adds the login, proxy headers and client
  certificate. The app only lets through your own `/plugin-api`, `/plugin-ws` and `/plugin-assets`, your
  settings and a short list of core reads (hosts, folders, permissions, current user, version, health,
  activity). Other core routes answer 403, so call your own backend instead.
- Images load straight from the server, without proxy headers or a client certificate.
- Nothing in `localStorage` survives closing the view. Keep preferences in settings.
- Other plugins' views, extensions and components are not there, and neither is the shell (`useShell()`
  is null). `/ui` names newer than the app's copy of the SDK make the view say it needs a newer app.
- The app checks your `engine.api` against the plugin API of its own copy of the SDK. When the app's API
  is too old for the range, it asks the user to update the app instead of opening the view. When the range
  is for an older API major, it asks to update the plugin. Ask only for the API you use.
- Turning a plugin off on the server hides it in the app the next time the app checks: when it comes back
  to the front, when the list is pulled down, or when any request answers 503 with your `pluginId`.

Termix 26.10.5 and older refuse any manifest with `mobile`, so a plugin that declares it needs
`"engine": { "termix": ">=26.10.6", "api": "^1.13" }`.

Capabilities and permissions are different things. A capability (`hosts:read`, with a colon) is what your
code may reach. A permission (`hello.use`, with a dot) is what a user may do.

## Backend

```ts
import type { Router } from "express";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import { notes } from "./tables.js";
import { registerRoutes } from "./routes.js";

export async function activate(ctx: PluginContext) {
  const notesTable = await ctx.db.define(notes);
  registerRoutes(ctx.http.router<Router>(), ctx, notesTable);
}

export async function deactivate() {
  // Everything registered through ctx is disposed by core.
}
```

Keep `deactivate()` quick. When the server shuts down, core gives each plugin 2 seconds to stop and then moves on, and programs started with `ctx.process.run` are ended either way.

Bundled as ESM for Node 22+ into `dist/backend.js`. Backend imports of your own files use `.js`.

### The plugin process (API 2)

Your backend runs in its own Node process, never inside the Termix server. It can read only its own
folder and the runtime, writes nothing, and opens no sockets, child processes, workers or native addons
unless a capability grants it. Everything else goes through `ctx`: each call is a message to core, which
checks your capabilities and the acting user, then answers. Secrets, the database connection, SSH
connections and credentials stay in core. In Docker each plugin also runs as its own Linux user.

| Capability        | What your process may then do                                              |
| ----------------- | -------------------------------------------------------------------------- |
| none              | Read your plugin folder, call `ctx`                                        |
| `files:own`       | Write your own data folder (`ctx.files.dataDir()`) with `node:fs`          |
| `network:sockets` | Open listeners and connections (`node:net`, `http`, `tls`, `dgram`, `dns`) |
| `process:spawn`   | Start child processes. Prefer `ctx.process`, which core runs and audits    |
| `device:serial`   | Load native addons (serialport)                                            |

WASI, `node:sqlite`, the inspector and `process.binding` are never available. Worker threads need
`"workers": true` in the `sandbox` block (plugin API 2.3): each worker keeps your process's limits and
loads the same guard first, `execArgv` is ignored, and a worker must start from a file (`eval: true` and
`data:` URLs are refused). Core restarts a
process that crashes, stops answering, goes past its memory limit (256 MiB unless `sandbox.memoryMb`) or
uses more than 80% of a CPU core for a minute. Too many crashes and the plugin is marked failed.
The desktop app (Termix 26.11.2+) runs each plugin process on its own pinned Node, the same major as the server image, with the same flags, plus an OS sandbox under it: an AppContainer and a job object on Windows, a Seatbelt profile on macOS, Landlock and seccomp on Linux. So the fence is the same as on a server: no files outside your grants, no child processes or sockets without the capability, and a memory cap. Desktop only code can't use `fs` or `child_process` freely either; use `ctx.desktop.local` for the user's own files and programs.

A plugin process stops after 10 idle minutes (`TERMIX_PLUGIN_IDLE_MINUTES`). A plugin with only routes
and sockets starts on its first request. One that registers things core calls on its own (operations,
services, registry values, event listeners, settings hooks, jobs) starts once at boot, and core keeps
those registrations while the process is stopped: calling one starts it again, and a job runs on core's
own timer. It keeps running while it has its own sockets or listeners open, a `schedule.after` job
waiting, or a call from core in flight. These stay up all the time: `sandbox.alwaysOn`, a provider on
core's request paths (`auth:provide`, `auth:policy`, `sync:provide`, `ssh:transport`,
`hosts:status-provide`, `hosts:lock`, `hosts:connect-policy`, `notify:hub`, `operations:approve`,
`system:tls`), a layout or theme, `providesSecret`, and a job shorter than the idle time.

A plugin with short jobs that often have nothing to do (watches nobody set up) can manage this itself
with `ctx.schedule.keepAwake?.(reason, awake)` (plugin API 2.8): call it with `true` while there is work
and `false` when there is none. Once it calls it, its short jobs run only while the process runs, and
core starts it at boot again if it had work when core last stopped. Call it with `false` in activate when
there is nothing to do, so core knows you manage it.

```json
"sandbox": {
  "schedules": [{ "id": "poll", "every": 60000 }],
  "events": ["host.deleted"],
  "registry": ["my-plugin.variables"],
  "memoryMb": 256,
  "alwaysOn": false,
  "workers": false
}
```

- `ctx.schedule.every(ms, fn, { id: "poll" })`: the id must be listed in `sandbox.schedules`. A woken
  process does not start a second timer for the same id; `runNow` still runs once on each start.
- `ctx.events.on(topic, fn)`: the topic must be listed in `sandbox.events`.
- `ctx.registry.provide(key, value)`: the key must be listed in `sandbox.registry`.
- Only plain data, functions, Buffers, Dates, Maps, Sets and Errors cross between your process and core.
  A class instance (your own or a library's) does not.
- Reads that used to be synchronous return Promises: `services.get`, `services.providers`,
  `registry.consume`, `registry.revoke`, `secrets.withdraw`, `hosts.sessionActive`, `ssh.poolKey`,
  `ssh.classifyKeyboardInteractive`, `ssh.requiresSecret`, `ssh.supportsBackground`,
  `auth.listSecondFactors`, `desktop.available`, `desktop.local.available`. Every method on a service or
  registry value from another plugin returns a Promise too.
- `db.transaction()` is not available. Use `ctx.db.batch([q1, q2])` for writes that must land together.
- Routes need string paths. Core strips `Cookie`, `Authorization`, `X-Api-Key` and
  `Proxy-Authorization` before a request reaches you.
- Your process gets no environment of core's. Variables you list in the manifest's `env` are passed
  through, except core's own secrets and anything that changes how Node starts.
  `VERSION` (the Termix version) and `TERMIX_DEPLOYMENT` (`desktop`, `docker` or `server`) are always set.
- You can only read your own folders. For a file an admin points you at (a config file mounted into the
  container), list its variable in `env` with `"file": true` and read it with `ctx.files.readEnvFile(name)`,
  which answers `{ text, modifiedMs }` or null when the variable is not set. Termix reads it for you, never
  from its data folder or its own key files, up to 5 MB. Read it on a schedule to notice changes. Secrets
  such a file points at (`{ env: NAME }`, `{ file: /run/secrets/x }`) come from `ctx.files.readSecret`, which
  needs `config:secrets`.
- SSH auth providers work: `prepare` gets a copy of the config without secrets and may set only
  `username`, `password`, `privateKey`, `passphrase`, `tryKeyboard`, `readyTimeout`, `timeout`,
  `keepaliveInterval` and `keepaliveCountMax` (a `retry` patch and `connectOptions` too). `env.client` is a stand-in;
  `applyCertificateAuth` knows it and Termix applies the certificate. `onAuthFailed` and
  `connectOptions` answer with a Promise. `startInteraction` gets a socket with only `send` and
  `on("close")`. `onBanner` and `onKeyboardInteractive` get the host without secrets and answer with a
  Promise; one that takes over 5 seconds counts as no answer.
- Login methods work. `start`, `callback` and `verify` get a plain copy of the request (`body`, `query`,
  `headers` without core's cookies, `ip`; `ctx.http.baseUrl(request)` works on it) and `request.res`
  with only `cookie` and `clearCookie`, for cookies named `tmxp_<your id with _>_...`. A thrown
  `LoginMethodError` keeps its `status`, `code` and `returnTo`. `ctx.auth.completeRedirectLogin(id, req,
res)` works from inside one of your own requests: Termix finishes the login on the live response.
- Keyboard-interactive handlers work. `detect` and `autoAnswerPasswords` get the host without secrets and
  answer with a Promise, with the same 5 second limit. Anything that reads `ctx.ssh.classifyKeyboardInteractive`
  or a prepared `onBanner` must await it.
- `ctx.process.run` works as before; core runs the program and `exited` resolves when it ends.
- Looking up a host name with `node:dns` needs `network:sockets`. With `network:probe`, call
  `ctx.network.lookup(name, { family: 4 })` instead: Termix looks it up and answers the first address or null.
- Cookies: requests reach you with only cookies named `tmxp_<your id with _>_...`, and a
  `Set-Cookie` you send is kept only for those names and without a `Domain`. Core's own login
  cookies never reach your process.
- `files:own` lets your process read and write its data folder.
- `ctx.ssh.prepare` and `ctx.ssh.openTransport` work for an ssh2 client your process runs itself. Core
  builds the config (with the password or key, so it needs `credentials:read`) and keeps the host key check:
  the `hostVerifier` in the config asks core about each key, and a `hostKeySocket` you pass must be one of
  your own sockets. `openTransport` always hands back `config.sock`, a stream core opened (direct, proxy,
  jump hosts or a provided transport), so your process needs no `network:sockets` for it. Nothing you write
  reaches the host until it has sent its SSH greeting. A stream you bring yourself (`config.sock` set before
  the call) is kept for a direct connection. Certificates from `applyCertificateAuth` are applied to your
  own client.
- `ctx.ssh.jumpChain` gives a client like `ctx.ssh.connect`'s. Every such client has `forwardOut` (a stream),
  `forwardIn`, `unforwardIn` and the `tcp connection` event; `accept()` gives a stream at once, and a
  connection you leave unanswered for 10 seconds is rejected. A `forwardOut` stream passed as `sock` to
  `ctx.ssh.connect` goes back to core, so its bytes no longer pass through your process.
- `ctx.desktop.local` works. `fs.openRead` and `pluginFetch` give streams, `fs.openDownload` takes one
  (`publish` waits until everything you wrote is on disk), and `pty.spawn` gives the same shell object.
- `ctx.hosts.locks.provide` needs `lockedHosts()` (every host you lock). Core reads locks synchronously,
  so it keeps a copy of what you report and reads your provider again every second.
- `ctx.hosts.status.provide` works with a class instance. Core keeps the last status it saw for each host
  for its synchronous reads and asks your `get` again in the background.
- `ctx.sync.provide` and `ctx.sync.host` work. `host.sessions.setCookie`, `clearCookie`, `middleware()`,
  `feed.listen` and `plugins.sendPackage` act on the live response, so call them only inside the request
  they answer. `replica.orderSelfReferences`, `entities.list()[n].covers`, `http.normalizeServerUrl`,
  `plugins.lastRemote` and `plugins.localNames` return Promises. A cookie other than the session one must
  be named `tmxp_<id>_*`.

### Moving from API 1

1. Raise `engine.api` to `^2.0.0`, `engine.termix` to the first core that runs plugin processes, and the
   SDK in `package.json` to `^2.0.0`.
2. List your schedules (with an `id` on each `every`), event topics and registry keys in `sandbox`.
3. Await the reads listed above, and every call on another plugin's service or registry value.
4. Replace `db.transaction()` with `ctx.db.batch()`.
5. Move direct `node:fs`, `net`, `http`, `child_process` use to `ctx`, or declare the capability that
   allows it. `termix-plugin validate` warns about each import that would be refused.
6. Run your tests with `createMockCtx({ sandbox: true })`, which applies the same rules, and check the
   frontend with `checkFrameApp` (see Frames).
7. Drop capabilities you no longer use, bump the version and add a CHANGELOG entry.

An API 1 plugin doesn't run at all. The plugins page names each one, and lists the plugins a newer Termix
won't run before an admin updates.

### What ctx has

| Member                                                                     | Capability                       | What it does                                                    |
| -------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------- |
| `pluginId`, `manifest`                                                     | none                             | Your id and manifest                                            |
| `log`                                                                      | none                             | Log lines tagged with your plugin                               |
| `db`                                                                       | `db:own`                         | Your own tables                                                 |
| `kv`                                                                       | `kv:own`                         | Small key value state                                           |
| `files.dataDir()`                                                          | `files:own`                      | A folder of your own                                            |
| `settings`                                                                 | none                             | Your settings                                                   |
| `secrets`                                                                  | `secrets:own`                    | Encrypted values per user, `seal`/`unseal` for your own tables  |
| `http`, `ws`                                                               | `network:serve`                  | Routes and sockets                                              |
| `rbac`                                                                     | none                             | Check the actor's permissions                                   |
| `hosts`                                                                    | `hosts:read`, `hosts:write`      | List, read, create, update and share hosts as the actor         |
| `ssh`                                                                      | `ssh:connect`, `credentials:use` | Connect to hosts through Termix's SSH pipeline                  |
| `credentials`                                                              | varies                           | The actor's saved keys, and protocol logins                     |
| `services`                                                                 | per service                      | Call other plugins and offer your own                           |
| `events`                                                                   | `events:core` for core topics    | Emit and listen for events                                      |
| `notify`                                                                   | `notify:send`                    | Send alerts to the Alerts inbox                                 |
| `fetch`                                                                    | `network:outbound`               | Outbound HTTP with SSRF protection                              |
| `process`                                                                  | `process:spawn`                  | Run programs on the server                                      |
| `schedule`                                                                 | none                             | Timers that stop on disable and never overlap                   |
| `audit.record`                                                             | none                             | Write your own audit line                                       |
| `sync`                                                                     | none                             | Sync your tables to a linked desktop                            |
| `auth`                                                                     | `auth:provide`                   | Login methods, second factors, SSH auth types                   |
| `auth.issueUserToken`                                                      | `users:impersonate`              | A short-lived session for calling Termix's API as a user        |
| `auth.policy`                                                              | `auth:policy`                    | Login rules: idle timeout, session length, second factors       |
| `sync.provide`                                                             | `sync:provide`                   | Answers all /sync requests: server sync, linked desktops        |
| `ssh.transports`                                                           | `ssh:transport`                  | Carries a host's SSH connection over your own stream            |
| `hosts.folders`                                                            | `hosts:write`                    | Create a folder row with a color and icon, remove it when empty |
| `users.getLocale`                                                          | `users:read`                     | A user's UI language                                            |
| `users.get`, `users.find*`, `users.listRoles`                              | `users:read`                     | Look up an account or list roles (API 2.9)                      |
| `users.create`, `update`, `setDisabled`, `delete`, `syncRoles`, `setAdmin` | `users:write`                    | Manage accounts, for a provisioning plugin like SCIM (API 2.9)  |
| `system`                                                                   | `system:tls`                     | The server's HTTPS certificate                                  |
| `plugins.list()`                                                           | `plugins:read`                   | Which plugins are installed                                     |
| `diagnostics.provide()`                                                    | none                             | Your section in the diagnostics report (Termix 26.11.3)         |
| `asUser(userId, fn)`                                                       | always audited                   | Run background work as a user                                   |
| `currentActor()`                                                           | none                             | The user the current call runs for                              |
| `disposables.add(fn)`                                                      | none                             | Extra cleanup on disable                                        |

### The actor

In a route the actor is the signed-in user, set by Termix. `ctx.currentActor()` returns it. Background
work with no request (a timer, an event) uses `ctx.asUser(userId, fn)`, which is audited and still applies
that user's permissions.

Background work that must call Termix's own HTTP API (the Termix CLI, say) asks for a session with
`ctx.auth.issueUserToken(userId, { purpose, ttlSeconds })` and sends it as `Authorization: Bearer <token>`.
It needs `users:impersonate` and `engine.api` `^1.3`, lasts 300 seconds by default and 900 at most, and is
audited as `plugin_user_token_issued`. The user's permissions apply, and it is refused on routes that change
their password, second factors, API keys or linked logins. `ctx.users.getLocale(userId)` gives the user's
UI language, like `zh_CN`, or null, for writing to them in it.

A plugin that provisions accounts from somewhere else (SCIM, an HR system) uses the `ctx.users` account
calls from API 2.9. `create` makes an account with no password and the user role, marked with the plugin
as `managedBy`; its first SSO or LDAP sign in with the same verified email is linked to it, and sign in
never renames it. `setDisabled` signs the account out everywhere, `syncRoles` only adds and removes the
roles you list as managed, and the last admin can never be turned off, deleted or demoted. A refused call
throws an error with `code` set to `not_found`, `username_taken`, `email_taken`, `last_admin` or
`invalid`. Every change is audited as `plugin_user_*` under your plugin's name. Check
`typeof ctx.users.create === "function"` before using them.

### Routes

Routes live at `/plugin-api/<id>/`, sockets at `/plugin-ws/<id>/`, on the main Termix port. You never need
your own port or an nginx change. Before your handler runs, Termix checks sign in, sets the actor, answers
503 if the plugin is off, parses JSON up to 2 MB and catches errors.

```ts
router.use(ctx.rbac.require("use") as never);

/**
 * @openapi
 * /plugin-api/hello/notes:
 *   post:
 *     summary: Add a note for the signed-in user
 *     tags:
 *       - Hello
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               text:
 *                 type: string
 *     responses:
 *       201:
 *         description: Note added
 *       400:
 *         description: Missing or empty text
 */
router.post("/notes", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return res.status(400).json({ error: "text is required" });
  const db = await ctx.db.client<BetterSQLite3Database>();
  await db
    .insert(notesTable)
    .values({ userId: ctx.currentActor() as string, text });
  await ctx.db.persist();
  res.status(201).json({ success: true });
});
```

- The `@openapi` path is the full path, starting with `/plugin-api/<id>/`. `build` turns these into
  `dist/openapi.json` and the docs site renders them.
- `ctx.http.router({ public: ["/webhook/:token"], bodyLimit: "20mb", rawBody: false })`. Public routes
  have no actor: check their token yourself. Core allows 120 public requests a minute per address;
  `publicRateLimit` raises that for a proxied page that loads its own assets. `publicAuthorization: true`
  passes the Authorization header to the public routes, for a protocol that sends its own bearer token (SCIM);
  Termix API keys and session tokens are never passed.
- `ctx.http.baseUrl(req)` is the public address, for callback URLs.
- A request made with a Termix API key has `req.apiKeyId` and `req.apiKeyScopes` (null is full access); a
  socket has `conn.apiKeyId`. For routes where a person must act, add `sessionOnly()` from
  `@termix-ssh/plugin-sdk/backend` (answers 403 to API keys), or check `viaApiKey(req)`. Termix 26.12.0.
- `ctx.ws.route("/live", (socket, conn) => ...)`. Long lived sockets should check
  `conn.isDataUnlocked()` per message. Core closes a socket (code 1008) within a few seconds of the login
  that opened it ending: sign out, revoke, password change, expiry or idle timeout. A public socket that came
  with a login ends with it too. Keep your own detach and reattach logic for that close. Sockets follow the
  same session rules as HTTP, so a session that must set up a second factor only reaches second factor
  plugins.
- `ctx.rbac.require("manage")` on a single route, `await ctx.rbac.has("manage")` in code. A full id like
  `hosts.edit` checks a core permission.
- Host access: `ctx.hosts.checkAccess(hostId, "connect" | "view" | "edit" | "manage")`.
- Transports: with `ssh:transport`, `ctx.ssh.transports.provide({ claims(hostId, host), open(host) })`, where `host` has `id`, `ip`, `port` and on Termix 26.10.6+ also `userId`, `syncId`, `connectionOrigin` and `localOnly`
  returns a stream the SSH client uses instead of a direct, proxy or jump host connection. Core also serves
  `/plugin-ws/core/ssh-relay?hostId=` for callers with connect access, so one Termix can relay to another.
- Managed hosts: with `hosts:lock`, `ctx.hosts.locks.provide({ isLocked, note, allowManualCreate, lockedHosts })` makes
  the hosts you manage read only for the UI, the API and other plugins (pins and order still work), and
  `allowManualCreate: () => false` blocks adding hosts by hand. Your own `ctx.hosts` writes still go
  through. `ctx.hosts.setShares(hostId, grants)` replaces a host's whole grant list, and
  `ctx.credentials.list()` finds the acting user's credentials by name.
- Nesting (Termix 26.12.1): `ctx.hosts.create` and `update` take `parentHostId`, a host the acting user owns. A
  parent takes the host out of its folder, and `null` takes it out of its parent (send `folder` with it to place
  it). A folder alone leaves the parent as it is. The host itself, one of its children or a host the user does
  not own throws. Older cores refuse the key, so catch that and write the host again without it.
- `ctx.credentials.setSshKeyCertificate(credentialId, certificate)` stores a CA-signed OpenSSH
  certificate (a `-cert.pub` line, or `null` to clear it) on one of the acting user's SSH key
  credentials. Core then offers key plus certificate on every connection through that credential, so a
  plugin that issues certificates can keep the credential current instead of asking the user to paste it.
- Second factor checks: `input.stepUpAt` is when the user last proved a second factor while signed in (Termix
  26.11.1+). Answer `request` with `requestKind: "verify"` and a tab of yours that calls `/ui` `listStepUpFactors`,
  `challengeStepUp` and `verifyStepUp`, drawing the factor with `useSecondFactors`.
- Connect policy: with `hosts:connect-policy`, `ctx.hosts.connectPolicy.provide({ check(input) })` is asked
  before every SSH config is built and every remote desktop login is handed out (`input` has `userId`,
  `hostId`, `protocol`, `purpose`, `profile`, `interactive`, `origin`). Return `{ decision: "allow" }`,
  `{ decision: "deny", reason }` or `{ decision: "request", reason, requestTab }`. The strictest answer of
  all providers wins and a provider that throws denies. SSH prepare then gives an error outcome with code
  `access-denied` or `access-required`, and `ctx.credentials.resolveHostProtocol` throws an error with that
  `code` and a `toJSON()` body for a 403. Keep `check` fast, it also runs for background polling.
  When your answer for a host changes, `ctx.hosts.connectPolicy.disconnect?.(hostId, { reason })` (Termix
  26.11.3) ends every connection core holds to it, for all users and plugins, and resolves to the count.
  `provide({ check, probes: true })` also asks you before status checks (profile `"probe"`): hosts you deny
  drop out of `ctx.hosts.probeTargets`.
- Status checks on a linked desktop (Termix 26.12.0): a target from `ctx.hosts.probeTargets` with `relayed: true`
  may only be reachable through the linked server. Check it with `ctx.ssh.probe(id)`, which goes through the relay,
  not with `ctx.network.tcpProbe`. A host object you build yourself for `ctx.ssh.connect` or `openTransport` gets
  its connection origin from the saved host, so the relay still applies.
- Secret references that need the person to unlock something first (Termix 26.11.3): register with
  `ctx.credentials.registerSecretResolver(scheme, resolve, { unlockTab })` and throw an error whose `code` is
  `"unlock-required"`. A connect by the person whose reference it is then gets `access-required` with your tab and
  `requestKind: "verify"`, so the terminal offers Verify. Anyone else gets a plain error.

Headers and cookies (Termix 26.11.2+): every answer from `/plugin-api/<id>/` and `/plugin-assets/<id>/` carries
`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` and a default
`Content-Security-Policy: object-src 'none'; base-uri 'none'; frame-ancestors 'self'`, so only Termix itself can
frame a plugin page. A route that serves its own HTML page sets its own `Content-Security-Policy`, which replaces
the default. Over HTTPS the session cookie is `__Host-jwt`; core
rewrites the request so plugins still read it as `req.cookies.jwt` and in the `Cookie` header as `jwt`.

### Errors

Errors from routes, sockets, listeners and timers count against an error budget. Five in a minute and
Termix turns the plugin off (state `failed`). A 4xx you send on purpose doesn't count. Validate input and
send 400s instead of throwing.

### SSH

```ts
const { client, dispose } = await ctx.ssh.connect(hostId, {
  purpose: "hello",
  profile: "background",
});
try {
  // use the ssh2 client
} finally {
  dispose();
}
```

`ctx.ssh.withConnection(hostId, { pool, purpose }, fn)` borrows a pooled connection for frequent short
commands. `@termix-ssh/plugin-sdk/host-commands` has helpers to detect the OS and run package manager and
sudo commands. `@termix-ssh/plugin-sdk/host-scripts` builds Docker, metrics, systemd and journal
commands and parses their output; send a script on stdin to the command `scriptShell()` returns. Hosts from
`ctx.hosts` never carry secrets. Pass the host or its id to `ctx.ssh`.

A connection with no terminal to prompt on refuses a host whose key was never trusted, unless the admin
turned on trust on first use. The error has code `HOST_KEY_UNVERIFIED` (or `HOST_KEY_CHANGED`) and tells the
user to open a terminal to the host once. Show that message as it is.

### The desktop app

Set `"runtime": "desktop"` in the manifest for a plugin that only makes sense on a desktop app. It never
loads on a server, ignores server sync and may declare `desktop:local`. Any plugin can declare
`desktop:local` and check `ctx.desktop.local.available()` at runtime.

`ctx.desktop.local` works on the desktop app's own backend only:

- `info()`: home folder, platform, user data folder, backend port and the linked server (url and token) or null
- `fs`: `list`, `mkdir`, `createFile`, `rename`, `ensureDir`, `exists`, `walk`, `trash`, `reveal`, `open`,
  `openInEditor` (API 2.8: the editor the person picked in the app, started by the app), `openRead` and `openDownload`. Downloads stay inside the folder the user picked, links in it are refused and
  an existing file is never replaced by accident
- `pty.spawn()`: a local shell, stopped when the plugin stops
- `pluginFetch(origin, subPath, init)`: calls this plugin's own routes on the desktop's backend ("local") or the linked server ("remote") as the acting user. Bodies can be streams, so a plugin can move big files without the renderer

Links (Termix 26.11.3): the desktop app opens for `termix://` links. Core only acts on `termix://host/<id>`
(after asking) and `--host=<id>` shortcuts. Every link also goes to `app.deepLinks?.onOpen((link) => ...)` in
the frontend as `{ url, source }`, first with the ones that came before you listened. A web page can send any
`termix://` link, so always ask before acting on one; `source: "command-line"` is a `--host` shortcut.

In a plugin process `process.execPath` is the app's pinned Node on every platform. Starting it still needs
`process:spawn`, or run the script through `ctx.process.run`, which core starts.

Use `ctx.audit.subscribe`, `list` and `exportBatches` (`audit:read`) to read the audit trail. Subscribers
are called after a line is stored and never delay the action that wrote it.

Every stored line carries `hash` and `prevHash`: each hash covers the line before, so a changed or removed line
breaks the chain. `ctx.audit.chain.status()` gives core's last hourly check, `verify()` runs one now and
`checkHead({ id, hash })` compares a head someone saved earlier (Termix 26.11.2+, API 2.2). Core alerts admins
itself when the chain breaks, so a plugin only shows it.

### Events, timers, alerts, services

```ts
ctx.events.on("host.deleted", ({ hostId }) => cleanUp(hostId)); // core topics need events:core
ctx.events.emit("plugin.hello.greeted", { name }); // your own: plugin.<id>.<name>
ctx.schedule.every(60_000, () => refresh(), { id: "refresh", jitterMs: 5_000 });
```

- Alerts go through `ctx.notify.send` (`notify:send`). Never build your own notification system.
- Offer a service: declare it in `provides` with a version and a permission, then
  `ctx.services.provide("hello.greetings", impl)`. The name starts with your id. Methods read the caller
  from `ctx.currentActor()`.
- Use a service: declare it in `requires`, then `await ctx.services.get<T>("snippets.access")`. Every
  method on it returns a Promise. Calls fail while no provider runs, so always handle that.

### Diagnostics report

Users make a diagnostics report to attach to a bug report. It already has your plugin's version, state,
errors, its server log lines and the console output of its frames. Add your own state with a section:

```ts
if (typeof ctx.diagnostics?.provide === "function") {
  ctx.diagnostics.provide({
    title: "Sessions",
    collect: () => ({ open: sessions.size, lastError }),
  });
}
```

- Only admins read it, and only while your plugin runs. A plugin that is asleep is not asked.
- Return plain JSON under 64 KB within 3 seconds. Core masks secret looking keys and text, but leave out
  secrets, host addresses and user data yourself.
- `app.openDiagnostics()` opens the report page with your plugin first, for a "Report a problem" button. In
  a frame it needs a click.

### Operations

Declare what your plugin can do in `contributes.operations`, and it shows up in Automations, Fleets, the
assistant, the CLI, the phone app and the command palette with no other wiring. It also gets per host results,
dry runs, run history, approvals and drift checks.

```json
"capabilities": ["operations:provide"],
"engine": { "termix": ">=26.11.1-0", "api": "^1.13" },
"contributes": {
  "operations": {
    "actions": [{
      "id": "demo.restart",
      "titleKey": "ops.restart.title",
      "scope": "host",
      "inputs": [{ "key": "name", "type": "string", "labelKey": "ops.restart.name", "required": true }],
      "risk": "change",
      "permission": "use",
      "hostAccess": "edit",
      "dryRun": "describe"
    }]
  }
}
```

```ts
ctx.operations.register("demo.restart", {
  describe: (input) => `Would restart ${input.name}`,
  run: async (input, { hostId, signal, log }) => {
    return { summary: `Restarted ${input.name}`, changed: true };
  },
});
```

- Actions: `scope` is `host`, `resource` or `server`. `risk` is `read`, `change` or `destructive`. Host actions declare
  `hostAccess`. Use `edit` for changes unless people with `connect` already do this today. A destructive action
  must use `edit` or `manage` and needs a confirm.
- Inputs use the settings field types, plus `required`, `pattern`, `optionsFrom` (a read action fills the choices)
  and type `resource`. Keys you did not declare are refused before your handler runs. `secret` values reach the handler
  but are never stored or shown. Mark private outputs `sensitive`.
- `dryRun`: `native` calls `run` with `dryRun: true` and nothing may change. `describe` calls `describe` instead.
- `check` names a read action that proves the result, used for drift. `undo` names the reverse action, and `run` returns
  `undoInput`. `idempotent` lets a rollout retry it. `exclusive` allows one at a time per host. `when` limits it to
  hosts by setting or OS.
- `surfaces`: the assistant and MCP are off until you set them true. Only do that for actions safe for a model to
  ask for. The rest are on unless you set them false.
- Resources describe a kind of thing, such as a container: a read action on one host returns `{ rows }` as `data`, and
  core draws the All hosts table and host page section. Attach actions with `scope: "resource"`.
- Signals are status tiles: a read action returns `{ value, status, label }` as `data`, with status `ok`, `warn`, `fail` or
  `unknown`. `fix` names the action offered when it is not ok. Keep these reads cheap, they run for every host.
- Declared actions appear in the bottom bar. For other work, call
  `const id = await ctx.jobs.start(title, onStop)` from a user's request. The optional stop handler cancels the work.
  Call `await ctx.jobs.update(id, percent)` as progress changes. Pass null for unknown progress.
  End with `await ctx.jobs.finish(id)` or `await ctx.jobs.fail(id)`. Each plugin can have 16 active jobs and start
  60 per minute. A plugin exit marks unfinished jobs as failed.
- Events: declare them, then call `ctx.operations.emit(id, payload, { hostId })`.
- Handlers must watch `signal` and stop when it fires. Throw on failure; a failed run never counts against your
  plugin's error budget. Throw an error with `code = "NEEDS_INTERACTION"` when a host needs a person to sign in first.
- Handlers have no request and no session. Take what you need from the input and `hostId`.
- Keep your REST routes. Inside one, call `ctx.operations.run(id, { hostId, input })` so a button press goes through
  the same checks and lands in the same history.
- A plugin that shows waiting approvals (needs `operations:approve`) reads them from `GET /operations/approvals` and
  decides one from a route of its own with `ctx.operations.approvals.decide({ approvalId, approve, comment })`. It only
  works inside one of your requests: the person on that request decides, with their own rights, and an API key
  request is refused. A frame can read approvals but never decide one itself.
- Cancel and undo work the same way (needs `operations:invoke`): from a route of your own call
  `ctx.operations.runs.cancel({ runId })` or `ctx.operations.runs.undo({ runId, confirmed })`. Only inside one of your
  requests, as the person on it, never with an API key. A frame can't post to `/operations/runs/:id/cancel` or `/undo`.
- To run another plugin's action, add `operations:invoke`, list it in `operations.invokes` and call
  `ctx.operations.invoke(id, { hostId, input, via: "automation" })`. It acts as the current user and rules still apply.
- `risk` is your plugin's claim. Plugins run in-process, so this is not a sandbox. Actions from plugins not signed as
  official count as `change` when rules decide what needs a person, and stay off the assistant and MCP until an admin
  allows them.
- Set `engine.termix` to at least `>=26.11.1-0`. Keep `engine.api` as it was unless you import something new from
  `/ui`, or the phone app will ask people to update to see your plugin.

### Shared packages

These come from Termix and are never bundled: `@termix-ssh/plugin-sdk`, `express`, `ssh2`, `ws`, `multer`,
`cookie-parser`, `axios`, `drizzle-orm`, `sharp` and every Node builtin. List the ones you use in
`peerDependencies`. Any other npm package is bundled.

### Workers and WebAssembly

Heavy work (decoding, encoding, parsing) belongs in a worker thread so it never blocks the server. Name
each worker entry in `package.json`:

```json
"termix": { "workers": { "engine": "src/backend/engine/worker.ts" } }
```

`build` bundles it alone into `dist/workers/engine.js`; start it with
`new Worker(new URL("./workers/engine.js", import.meta.url))`. A worker bundles everything it imports and
can't use the shared packages above, so it must not import `@termix-ssh/plugin-sdk`. Talk to it with
`postMessage`.

Importing a `.wasm`, `.ttf` or `.otf` file gives its bytes as a `Uint8Array`, in `build` and in tests, so a module ships
inside the bundle with no file to find. Compile it once on the main thread with `new WebAssembly.Module`
and post that to each worker. Add `declare module "*.wasm" { const bytes: Uint8Array; export default bytes; }`
to a `.d.ts` in the plugin.

## Database

Needs `db:own`. Define tables once in TypeScript, generate migrations for SQLite, PostgreSQL and MySQL,
query with [Drizzle](https://orm.drizzle.team/).

```ts
// src/backend/tables.ts
import {
  defineTable,
  id,
  refUser,
  text,
  timestamp,
} from "@termix-ssh/plugin-sdk/db";

export const notes = defineTable(
  "notes",
  {
    id: id(),
    userId: refUser(),
    text: text().notNull(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  { indexes: [{ name: "idx_p_hello_notes_user_id", columns: ["userId"] }] },
);

export const tables = [notes]; // termix-plugin migrations reads this
```

The table is stored as `p_<id with dashes as underscores>_notes`. Index names should use the same prefix.

| Builder                                        | Type                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| `id()`                                         | Auto increment key                                                          |
| `text()`                                       | Any length string. Not indexable                                            |
| `varchar(n)`                                   | String up to `n` (255 default). Indexable                                   |
| `integer()`, `bigint()`, `real()`, `boolean()` | Numbers and booleans                                                        |
| `timestamp()`                                  | A time, stored as text                                                      |
| `json()`                                       | JSON stored as text. Not indexable                                          |
| `encryptedText()`                              | Text encrypted with the owning user's key                                   |
| `refUser()`                                    | A user id. Rows are deleted with the user and included in their data export |
| `refHost()`                                    | A host id. Rows are deleted with the host                                   |

Modifiers: `.notNull()`, `.unique()`, `.primaryKey()`, `.default(value)`, `.defaultNow()`.

After any change to `tables.ts`, run `npm run migrations` and read the three new files. Renames and type
changes are refused rather than guessed: write those by hand, for all three databases. A migration may only
touch your own tables. `createTestDb` applies them in tests, so a broken one fails `npm test`.

Query through `const db = await ctx.db.client()`, then `await ctx.db.persist()` after writes
(`persist({ lazy: true })` for frequent low value writes). `ctx.db.dialect` says which database runs.

Other storage: `ctx.kv` for a few values (`get` answers `null` for a key never set), `ctx.settings` for settings, `ctx.secrets` for secrets,
`ctx.files.dataDir()` for files. To sync a table to a linked desktop, use `ctx.sync.registerEntity` and
`contributes.syncEntities`. The entity name is part of the protocol and never changes.

A registered table syncs the rows each user owns, both ways. A table with a unique key besides `id` (one row per
host) should set `matchOn: ["hostId"]` (Termix 26.11.1+): when both sides made that row, the inbound one takes over
the local row instead of failing on the key. For data you keep for the whole server (a shared
library, rows other users share), register a read only entity with `table: null`, `readOnly: true` and `load`,
`write` and `erase` (Termix 26.10.6+). `load(userId)` returns the rows that user should get, each with a
`syncId`. The desktop keeps them with `write` and drops them with `erase`, and never pushes them back:

```ts
ctx.sync.registerEntity({
  type: "sharedIcons",
  table: null,
  readOnly: true,
  order: 70,
  load: (userId) => iconsVisibleTo(userId),
  write: (userId, row) => storeCopy(userId, row),
  erase: (userId, syncId) => dropCopy(userId, syncId),
});
```

## Frontend

```tsx
import {
  useTranslation,
  type TabProps,
  type TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { EmptyState, PanelShell } from "@termix-ssh/plugin-sdk/ui";
import { Hand } from "lucide-react";

function HelloTab(_props: TabProps) {
  const { t } = useTranslation();
  return (
    <PanelShell icon={<Hand className="size-4" />} title={t("tab.title")}>
      <EmptyState title={t("tab.empty")} />
    </PanelShell>
  );
}

export function activate(app: TermixApp) {
  app.registerRailItem({
    id: "hello",
    icon: Hand,
    titleKey: "tab.title",
    kind: "tab",
    permission: "use",
  });
  app.registerTab("hello", HelloTab, {
    icon: Hand,
    titleKey: "tab.title",
    singleton: true,
    hostless: true,
  });
}
```

Every `register*` returns an undo function, and everything is undone on disable. Each component runs in
your plugin's error boundary and Suspense.

| Member                                                                             | What it does                                                      |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `registerRailItem`                                                                 | A sidebar rail button                                             |
| `registerTab`, `registerPanel`                                                     | A tab type or sidebar panel (id in `contributes.tabs` / `panels`) |
| `registerCompanion`, `toggleCompanion`                                             | A panel beside any host tab, bound to its host and handle         |
| `registerCompanionLayout`                                                          | Per host on/off, side, order and hidden panels for a tab type     |
| `registerDashboardCard`                                                            | A dashboard card (`contributes.dashboardCards`)                   |
| `registerHostAction`                                                               | A host button, palette entry or default connect                   |
| `registerHostEditorSection`                                                        | Your own host editor section (host settings get one for free)     |
| `registerHostProtocol`                                                             | A connection protocol next to SSH                                 |
| `registerHostBadge`, `registerHostContextMenuItem`                                 | Badges and menu items on host rows                                |
| `registerHostStatusIndicator`                                                      | The status dot or stripe on a host row (a layout draws it)        |
| `registerHostEditorToolbarItem`                                                    | A control in the host editor toolbar (a layout draws it)          |
| `registerHostTreeChildren`                                                         | Containers or guests under a host in a host tree (a layout draws) |
| `registerHostIcon`                                                                 | The icon left of a host's name (a layout draws it), Termix 26.12  |
| `registerPaletteEntry`, `registerPaletteGroup`                                     | Command palette entries                                           |
| `registerKeybindingAction`, `registerKeybindingDefault`                            | Bindable actions                                                  |
| `registerSettingsComponent`                                                        | A component for a `custom` settings field                         |
| `registerAction`, `invokeAction`                                                   | Actions across plugins                                            |
| `registerSlotContribution`, `declareActionSlot`                                    | Fill or own a UI slot                                             |
| `registerComponent`, `registerExtension`                                           | Offer a component by id, add to an extension point                |
| `registerOnboardingStep`                                                           | A first run setup step (`section`, `position`, `replaces`)        |
| `registerLoginMethod`, `registerSecondFactorUI`, `registerSshAuthEditor`           | Enrolment screens and SSH auth editors                            |
| `registerLayout`                                                                   | A whole-app layout (`contributes.layouts`, API 1.4)               |
| `api`                                                                              | Axios client for your `/plugin-api/<id>/` routes, auth included   |
| `fetch(path)`, `wsUrl(path)`                                                       | Raw fetch for streams, socket URL and auth                        |
| `docs`, `tabs`, `confirm`, `listHosts`, `getHost`, `t`, `hasPermission`, `desktop` | Helpers                                                           |
| `onSettingsChanged`, `onDispose`                                                   | Hooks                                                             |

For a host page that changes sections, register the tab with `reuseByHost: true` (Termix 26.12.1+). Opening it again for the same host passes the new tab data to the existing page.

A link like `<termix>/?view=<name>&id=12` normally shows the tab's `standalone` component full screen. To
open the app on your tab instead, list the name in `appViews` (Termix 26.12.1+). The app signs the person in
when needed, opens the tab with `data.viewLink` set to `{ view, params }` (here `{ id: "12" }`) and drops the
link from the address. Keep a `standalone` for the desktop app and for older Termix versions, which still
show it.

```tsx
app.registerTab("items", ItemsTab, {
  singleton: true,
  hostless: true,
  appViews: ["item"],
  standalone: ItemPage,
  standaloneViews: ["item"],
});

function ItemsTab({ tab }: TabProps) {
  const link = tab.data?.viewLink as ViewLinkTabData | undefined;
  const id = link?.view === "item" ? link.params.id : undefined;
  // ...
}
```

Badges, status indicators and toolbar items take `{ id, when(host), useValue(host), order? }`; lower
`order` comes first. `useValue` returns a data value (see Data slots below) that the layout draws: a badge,
dot or text for badges and status indicators, a badge or text for toolbar items. A `component` still works
for a plugin that runs in the page, but never in a frame. An onboarding step sits in a section (`start`, `setup`, `explore`, `security`) or at an exact
`position` from 1 to 99. `replaces: ["preset"]` lists older step keys the step took over, so people who saw
those are not shown it again.

Branding: a plugin that owns the app name, tagline and logo provides
`ctx.registry.provide("<id>.brandingProvider", async () => ({ appName, tagline, logo }))` in its backend.
Core reads it for `GET /users/branding` (the login page, the browser tab and the sync server name) and falls
back to "Termix" with no logo when no plugin provides one. `logo` is a PNG data URL or null.

Hooks from `@termix-ssh/plugin-sdk/frontend`: `useTranslation`, `usePermission`, `useSettings`, `useHost`,
`useHosts`, `usePluginApi`, `useCurrentUser`, `useTheme`, `useToast`, `useDocsUrl`, `useTabs`,
`useSlotContributions`, `useSshAuthTypes`, `useExtensions`, `useShell`.

Shared from Termix and never bundled: `react`, `react-dom`, `i18next`, `react-i18next`, `sonner` and the
SDK's `frontend` and `ui`. Anything else, like `lucide-react`, is bundled. A host your code gets only carries
your own host settings, under `host.pluginSettings[<id>]`.

### Frames (API 2)

A plugin API 2 frontend never runs in the app's page. Termix 26.11.2 and newer load it into sandboxed
frames (`sandbox="allow-scripts"`, an opaque origin, no cookies), served from your own
`/plugin-assets/<id>/_frame/`. Your code stays the same: `activate(app)`, the hooks and the UI kit work as
before, with the same look and theme.

- One hidden background frame runs `activate` and keeps what has no view of its own: actions, palette
  groups and entries, keybinding runs, rail badges, host dots, companion defaults and `shell.overlay`
  components. Every view (tab, panel, card, companion, widget, settings component, host editor section,
  slot component) is its own frame, which runs `activate` too. `app.frame.role` is `"background"` or
  `"view"`; skip polling and timers in views.
- Module state is per frame. Code that opens a dialog from anywhere (a palette run, a keybinding) belongs
  in the background frame, next to its `shell.overlay` component.
- What you register reaches the shell as data. Icons must come from `lucide-react` (the shell draws them
  by name). Functions become calls into your frame, so a sync callback the shell reads while drawing
  (`when`, `label`, `items`, `validate`, `visible`) answers its safe default first, then your real
  answer once the frame replied. Keep them cheap and pure.
- A companion's `getHandle()` returns a handle whose methods return promises. `sendInput` and `paste`
  need `terminal.sendToActive` or `terminal.sendToSession` in your manifest `uses`.
- `app.api`, `app.fetch` and `app.wsUrl` reach only your own routes, with a short token the shell renews.
  The SDK hooks and the UI kit read core through the shell, which allows a fixed list: the user, their
  permissions, hosts (with only your settings), credentials without secrets, your own settings, operations
  and activity. Saved passwords are not available to a frame.
- `invokeAction` runs your own actions and the ids in your manifest `uses`. Opening links, downloads,
  the clipboard, toasts and confirms go through the shell. `localStorage` works and is kept per plugin.
  `navigator.clipboard` has `writeText`, `readText` and `read`; `read` returns only pictures and plain text.
- To save a file, click an `<a download>` link to a `blob:` URL, or for anything big call
  `app.downloadFromApi("/download?path=...")` with one of your own GET routes: the browser downloads it
  straight from the server, so the save dialog shows at once and the file never sits in memory. Send
  `Content-Disposition` with the file name. It needs Termix 26.12.0, so check it exists and keep the blob
  path as a fallback.
- Every frame runs activate with its own copy of your module state, so a view can't read what another
  view keeps in a module variable. To reach the background frame, give it an action registered with
  `registerAction(id, handler, { private: true })` and call it from the view: functions in the arguments
  arrive as references back to the view. A private action runs only for your own frames, even when
  another plugin lists it in `uses`.
- Not available in a frame: host badges, status indicators and editor toolbar items with a `component`
  (use `useValue`). Layouts, themes and Sync are the shell itself: only an official plugin
  with `ui:layout`, `ui:theme` or `sync:provide` runs in the page. Anyone else's stays in its frame, where
  `registerLayout` fails. Termix 27.1 removed the 26.11.3 switch that let community layouts and themes run
  in the page. Other plugins' parts work, see Other plugins' parts in a frame below.
- What a frame can't reach, the shell does for it: sign in steps are drawn from what your backend describes
  (see Auth and protocols), `app.auth.webauthn` runs passkey steps, `app.serial` opens a serial port in the
  browser, and `NativeView` with a `grant` shows a web page. Each needs a click in your frame first where the
  browser asks for one.
- `useShell()` in a frame is read only: `tabs.list`, `tabs.activeId`, `tabs.topLevel`, `split.summaries`,
  `env.user`, `env.isMobile`. `tabs.setActive` works right after the person used your frame. Anything
  that changes the shell for other plugins (docks, the palette, logout) does nothing there.
- A popover or dropdown can't leave its frame. Keep menus in tabs and panels, not in small slots.
- Nothing in a frame loads from another site or sends data to one. Pictures, video and fonts come from your
  own assets, `data:` or `blob:` URLs; a nested frame may only show your own assets and routes. For a
  picture from elsewhere (an icon, a background), fetch `/plugins/<your id>/image?url=<address>` and show
  the blob: it needs `network:outbound` or `network:sockets`, takes images up to 5 MB and never reaches the
  server itself or cloud metadata. A page from another site goes in `NativeView` with a `grant` your
  backend makes for an address it trusts (`ctx.desktop.grantView`, `desktop:window`).
- A background frame shows dialogs over the whole app only right after the person ran one of your actions,
  palette entries, keybindings or slot buttons. Opening a link, the clipboard and revoking API keys need a
  click in your frame just before; a download one in the last two minutes.

Check that your activate works in a frame with `checkFrameApp` from `@termix-ssh/plugin-sdk/testing`:

```ts
import { checkFrameApp } from "@termix-ssh/plugin-sdk/testing";
import manifest from "../../manifest.json";
import * as plugin from "../../src/frontend";

it("runs in a frame", async () => {
  const { problems } = await checkFrameApp(plugin, { manifest });
  expect(problems).toEqual([]);
});
```

It returns a `FrameCheckResult` with each registration as the shell would get it and the `problems`
found. `app.frame` is a `FrameInfo`.

`checkFrameViews` goes further: it renders every view you register (tabs, panels, cards, companions,
settings, host editor sections, slot components, extensions) with the mock shell, and runs every request
they send through the same list the shell uses for frames. `refused` lists the core requests a frame would
be refused, like `GET /users/list`:

```ts
import { checkFrameViews } from "@termix-ssh/plugin-sdk/testing";

it("asks core only for what a frame may reach", async () => {
  const { refused } = await checkFrameViews(plugin, {
    manifest,
    hosts: [host],
  });
  expect(refused).toEqual([]);
});
```

Your own routes answer `{}` unless you pass `respond(method, path)`. `errors` lists views that threw while
rendering with that data, which is not a frame problem by itself.

A component you put in a slot owned by a plugin that runs in the page sizes itself the way the slot's owner
declares: `declareActionSlot({ id, accepts, fit })` with `fit` `"inline"` (as wide and tall as the
content, for row items and badges), `"content"` (full width) or `"fill"` (the whole box). Without it the
shell guesses from the slot id. A `fallback` element the owner passes stays in the page and shows while
your framed component draws nothing.

### Other plugins' parts in a frame (API 2.7)

Your frame can show other plugins' parts: a slot you declared, an extension point or component id under
your own plugin id (`homepage.widgets` for Homepage), or any id you list in manifest `contributes.uses`
(`terminal.view`). Read them as always, with `useSlotContributions`, `ComponentSlot`, `useExtensions`,
`getExtension`, `usePluginComponent` or `PluginComponent`. Each component you get is a placeholder: Termix
draws the other plugin's own view in its own frame over that spot, clipped to your frame. You never get a
handle on it and it never learns about you.

- Props cross as data, functions by reference. A `host` you pass reaches the other plugin as its own copy
  of that host.
- Sizes follow the part: `fill` takes the box you give it, `content` takes your width and its own height,
  `inline` its own width and height. Draw it with `ForeignSlot` from the UI kit to add a class, a style or
  `interactive={false}`.
- A tab whose page scrolls with parts on it should call `useShellScroll(true)` (API 2.9): Termix then
  scrolls the tab and your page lays out at its full height, so the parts move with it instead of trailing
  behind. Drop your own scroll box meanwhile, and turn it off while something needs a fixed height (a full
  size session, a drag). `position: fixed` and `sticky` then sit against the whole page, not the tab.
- A part's placeholder gets `data-foreign-shown` once it has drawn (Termix 26.11.2). A page that should
  appear all at once can keep a spinner over itself (hide the page with `visibility: hidden`, so the parts
  hide too) until every `[data-foreign-id]` in it has it, with a time limit.
- Inside `ForeignInteractive interactive={false}` the parts take no clicks, so an edit mode can drag and
  resize the boxes around them. `TileGrid` does this while editing.
- Parts hide under your menus and popovers. The UI kit's Popover, DropdownMenu, Select, Sheet, Dialog,
  AlertDialog, Tooltip, InlineView and PanePrompt do it for you; for one you draw yourself, put
  `useForeignOccluder()` on its element or wrap it in `ForeignOccluder`.
- Tab moves through a part and on, keyboard shortcuts keep working, and a wheel move the part can't use
  scrolls your page.
- `declareActionSlot({ fit: "overlay" })` is for parts drawn over something, like prompts over a terminal:
  they cover the box, are see-through and take clicks only while they draw something.
- In tests, pass `others` to `renderWithApp` with the parts you expect: `{ slots: { "my.slot": [{ actionId,
component }] }, extensions: { "my.widgets": [...] }, components: { "terminal.view": View } }`. They draw
  in place, as they do in the page.

Slots you can fill include `terminal.toolbar`, `terminal.sidePanel`, `terminal.overlay`,
`dashboard.counters`, `admin.userTabs`, `hosts.importMenu`, `hosts.panel`, `credentials.badges`,
`shell.overlay`, `shell.rightEdge` and `tab.menu`, plus the data slots below. See
https://docs.termix.site/develop/more-extension-points.

### Data slots (API 2.6)

Small things drawn once per host or per tab (usage bars on a dashboard row, a badge, a toolbar readout)
are data, not components. A framed component costs one iframe per row, so 20 hosts would mean 20 frames.
Give a data slot plain values instead and the shell draws them, the same way for every plugin:

```ts
app.registerSlotContribution("dashboard.hostRow", {
  actionId: "my-plugin.row",
  titleKey: "row.title",
  kind: "data",
  useValue: (context, rowKey) => {
    const usage = useUsage(Number(rowKey), context.online === true);
    if (!usage) return null;
    return { shape: "bars", items: [{ label: t("cpu"), value: usage.cpu }] };
  },
});
```

`useValue` is a hook. It runs once per row on screen, with the owner's context (plain JSON; `host` is your
own host record) and the row key, a host id or a tab id. In a framed plugin it runs in the background frame
and only the values cross, so start polling only for rows you are called for and stop when the row goes.
Return `null` to draw nothing, so the owner's fallback shows.

| Shape   | Value                                                        | Drawn as                         |
| ------- | ------------------------------------------------------------ | -------------------------------- |
| `bars`  | `items: [{ label, value: 0..1 or null, tone?, detail? }]`    | Usage bars, warn at 70%, bad 90% |
| `stat`  | `items: [{ label, value, unit?, tone?, tooltip? }]`          | A label with a number or word    |
| `badge` | `label, tone?, tooltip?, actionId?, icon?, color?, variant?` | A small bordered label           |
| `dot`   | `tone, label`                                                | A status dot, label as tooltip   |
| `text`  | `text, tone?, tooltip?, actionId?, icon?, color?`            | A short line                     |

Tones are `default`, `good`, `warn`, `bad` and `muted`. Return an array to draw several in order. An
`actionId` must be one of your own actions; it runs with the row's context on click. The shell checks every
value: unknown shapes, bad tones and items without a label are dropped, bars clamp to 0..1 and text is cut
short.

From Termix 26.11.3 a badge or text can carry `icon` (a Lucide name like `"KeyRound"`) and `color` (`#rgb` or
`#rrggbb`, used instead of the tone and mixed with the theme so it stays readable). A badge's `variant` is
`outline` (default), `filled` or `icon` (the icon alone, the label as its tooltip). Older versions ignore them.

Data slots in Termix: `dashboard.hostRow` (bars, stat, text; context `hostId`, `host`, `online`),
`dashboard.hostRowBadge` (badge, replaces the row's status badge while you return one),
`homepage.hostMetrics` (bars, stat, text; context `hostId`, `online`, `shownMetrics`) and
`terminal.toolbarStatus` (bars, stat, text; row key is the tab id, context `hostId`, `isConnected`,
`active`) and `credentials.badges` (badge, text; row key is the credential id, context `credentialId`).
Row buttons, like `credentials.rowActions`, are `kind: "button"` with an `icon`: the owner runs your action
with the row (`{ id, name }` for a credential), so they need no component either. `DATA_SLOTS` in `@termix-ssh/plugin-sdk/manifest` lists them.

To own a data slot, declare it and draw it with `DataSlot` from the UI kit:

```tsx
app.declareActionSlot({
  id: "my-plugin.row",
  accepts: ["data"],
  shapes: ["bars", "stat"],
  rows: "host",
});

<DataSlot
  slotId="my-plugin.row"
  rowKey={host.id}
  context={{ hostId: host.id, host, online }}
  fallback={<OwnBadge />}
/>;
```

`layout` is `"row"` (side by side, the default), `"stack"` (one per line, for cards) or `"inline"`
(toolbars). `DataValues` draws values you already have. `HostDataItems` draws a host's badges, status
indicators or editor toolbar items. `termix-plugin validate` warns when a component goes into a data slot
or a per row slot, and when a host badge, status indicator or toolbar item gets a component.

In tests, `renderSlot(slotId, props)` from `renderWithApp` draws data contributions too,
`readDataValues(slotId, context, rowKey)` returns what your hooks gave per action id, and
`renderHostItems("badge" | "status" | "toolbar" | "icon", host)` draws your host values.

## Layouts and themes

A plugin can replace the whole app layout or add themes (API 1.4). Users pick both in Settings, Appearance;
admins set the default for everyone.

Setup has a Pick a layout step that shows each layout with a screenshot and a button for the manifest's
`video`. The screenshot is `docs/layout-preview.png` on the default branch of the plugin's GitHub
`repository` (Termix 26.11.3+). Make it 1600x1000 of the dashboard with a few hosts and tabs open, using
demo data. Without it the step draws a plain placeholder.

A layout is declared in `contributes.layouts` (`id`, `label`, optional `description` and `defaultTheme`) and
needs the `ui:layout` capability, which admins see as high risk because a layout draws every screen. Register
it in `activate`:

```tsx
import { useShell, type TermixApp } from "@termix-ssh/plugin-sdk/frontend";
import {
  ShellConfirmCapture,
  SurfaceScope,
  TabStage,
} from "@termix-ssh/plugin-sdk/ui";

function MyLayout() {
  const shell = useShell();
  if (!shell) return null;
  return (
    <div className="flex h-dvh w-screen flex-col bg-background">
      <header>
        {/* tabs from shell.tabs.topLevel, shell.palette.open() and so on */}
      </header>
      <SurfaceScope kind="tab">
        <ShellConfirmCapture />
        <TabStage />
      </SurfaceScope>
    </div>
  );
}

export function activate(app: TermixApp) {
  app.registerLayout({
    id: "my-layout",
    label: "layout.name",
    component: MyLayout,
  });
}
```

- `useShell()` is the live shell with nothing drawn: tabs, splits, hosts, the left and right docks, the
  command palette, the registries as hooks and the user. Core keeps all the state, so switching layouts keeps
  every session.
- `TabStage` is where tabs show. Place it anywhere; tabs are never remounted when it moves, so a terminal
  keeps its connection. Wrap it in `SurfaceScope kind="tab"` with a `ShellConfirmCapture` inside, so
  close questions and inline views show over the tab area. Overlays and onboarding stay in core.
- The layout draws the command palette. Core keeps whether it is open (`palette.isOpen`, Ctrl+K calls
  `palette.open()`) and what is in it (`usePaletteEntries`, `usePaletteGroups`, rail items, hosts).
- The shell always keeps a home tab with the id and type `dashboard`. `useShell()` leaves it out until some
  plugin registers a `dashboard` tab type, so a layout without a home screen has no empty tab to draw.
- Settings, Manage and the host editor belong to Classic Layout. A layout without them should still render
  `LookSettings` somewhere so people can switch back. `tabs.openSingleton("plugins")` opens core's own
  Plugins tab in any layout. Switching layouts closes the tabs the old layout's plugin declared.
- `mobileComponent` is used on phones and narrow windows. The desktop app always gets `component`.
- Only the chosen layout's plugin is loaded. If it fails to load or crashes twice, Termix shows a repair
  screen where people can switch, reset, update, turn it off or (for a bundled plugin) restore the copy that
  shipped. `?safe-layout=1` opens it any time.
- Termix has no layout of its own. The default is the bundled Classic Layout plugin
  (https://github.com/Termix-SSH/Plugin-Classic-Layout), which is also a full example. It owns the rail,
  sidebar, tab bar, docks, Dashboard, Manage, Settings and command palette, registers the `dashboard`,
  `host-manager` and `settings` tab types, and offers the host list and dashboard as the components
  `classic-layout.hostTree` and `classic-layout.dashboard` for other plugins to place with `PluginComponent`.
  It reads the shell with `useShellController()` from `@termix-ssh/plugin-sdk/ui`, which exposes more than
  `useShell()` and may change with Termix. A third party layout should start from `useShell()`.

A theme is CSS only. Declare it in `contributes.themes` (`id`, `label`, `mode` light or dark, `css` path,
optional `swatch` colors for the picker) with the `ui:theme` capability. The id becomes a class on `<html>`,
so the file may only hold rules whose selectors start with `.<id>`, `:root.<id>` or `html.<id>`, optionally
inside `@media` or `@supports`. `@import`, other at-rules, and any `url()`, `image-set()` or `src()` that
is not a `data:` image or font or a relative path inside the plugin (no root paths, no climbing out, CSS
escapes included) are refused by `termix-plugin validate`, when the plugin loads and again when the file is
served. So a theme can't load anything from elsewhere or send page values anywhere. Set the same tokens core's themes set (`--background`,
`--foreground`, `--card`, `--border`, `--muted` and the rest).

A plugin that only holds themes needs no code. Leave out `src/`: `termix-plugin build` writes an empty backend and
`validate` does not ask for a frontend. Keep the CSS in `themes/` and a test that checks it with
`validateThemeCss()`. Notes:

- A theme with the id of a built-in (`light` or `dark`) replaces core's basic copy while the plugin runs.
- The first theme a bundled default-look plugin lists is the default for new installs.
- Themes show in the picker in the order core lists its own, then the plugin's order.
- A theme someone saved that no longer exists shows as System. It comes back when the plugin does.
- Accent color, UI font, font size and density are not part of a theme. Core applies them on top.
- Bundled Classic Themes (https://github.com/Termix-SSH/Plugin-Classic-Themes) is a full example.

### Things inside a host

Layouts with a host tree (like Host Layout) can list what runs inside a host, such as containers or guests,
under it. Register a provider; its hook only runs while the tree shows that host expanded, so it may load data.

Each item names the tab a click opens on the host, and `data` tells that tab what to show (Termix 26.11.3+):

```tsx
app.registerHostTreeChildren?.({
  id: "containers",
  titleKey: "tree.containers",
  when: (host) => host.pluginSettings?.docker?.enabled === true,
  useChildren: (host) => {
    const { list, loading } = useContainers(host.id);
    return {
      loading,
      items: list.map((c) => ({
        id: c.id,
        label: c.name,
        kind: "container",
        state: c.running ? "running" : "stopped",
        tabType: "docker",
        data: { focus: { container: c.id } },
      })),
    };
  },
});
```

A layout reads them with `<HostTreeChildren host={host}>{(groups) => ...}</HostTreeChildren>` from the `ui`
entry. Items are plain data, so this works from a frame.

### Host icons

A plugin can give hosts the icon left of their name (Termix 26.12.0+). The hook returns an icon value or null;
the first plugin by `order` with a value wins. It works from a frame:

```tsx
app.registerHostIcon?.({
  id: "brand",
  when: () => true,
  useValue: (host) => {
    const pick = useIconFor(host.id);
    return pick
      ? {
          shape: "icon",
          image: pick.dataUrl,
          tooltip: pick.name,
          corner: { tone: "good" },
        }
      : null;
  },
});
```

`icon` is a Lucide name, `image` a base64 `data:` URL (PNG, JPEG, GIF, WebP or SVG, up to 64 KB; links to
other sites are dropped), `text` up to 3 letters. `color` and the `corner` mark are optional. A layout draws it
with `<HostLeadingIcon host={host} size="compact" | "large" fallback={...} />` from the `ui` entry.

## Looking native

Build UI from `@termix-ssh/plugin-sdk/ui` so it matches Termix and follows the theme. The full list of
exports with props is the `ui` section of `stable-api.json` in the Termix repo
(https://github.com/Termix-SSH/Termix/blob/main/packages/plugin-sdk/stable-api.json).

- Web pages: your backend calls `ctx.desktop.grantView({ url, ignoreCert })` (needs `desktop:window`, inside a
  person's request) and hands the frame the `grant`. `<NativeView grant={grant} />` then shows the page: a native
  view in the desktop app, a credentialless sandboxed iframe in a browser. The frame never names the address, and
  only a grant can trust a bad certificate (desktop only). It fills its element, hides while a dialog or menu is
  open, and each grant works for ten minutes for the person who asked. In the desktop app a fresh grant for the same
  person, plugin, origin and certificate rule keeps the page's login across reloads and reopened tabs. That login is
  kept in memory only and ends when Termix quits or the person signs out, and pages on this computer (loopback) always
  start signed out. `url` still works for a plugin in the page.
- Serial ports in the browser: `app.serial.request({ baudRate, dataBits, stopBits, parity, filters }, { onData,
onClose })` (needs `device:serial`, call it from a click in your frame) opens the browser's port picker and
  resolves `{ write(bytes), close() }` for the port the person picked, or null when they picked none. Check
  `app.serial?.available` first; Firefox, Safari and phones have no Web Serial.
- Square: panels, cards and containers have no rounded corners. Small controls may stay rounded.
- Flat: borders, not shadows. Use theme tokens like `border-border`, `bg-background`,
  `text-muted-foreground`, `text-destructive`. One accent, `text-accent-brand`. Don't add colors.
- Small type: most text 11 to 13px.
- To make someone prove a second factor (a connect policy that asks for a step up), call `app.stepUp()`. The shell
  shows the factor screen and answers true or false; never draw factor screens or post to `/users/auth/step-up` yourself.
- No new modal dialogs. Ask with `useConfirm()`, open views in place with `InlineView`, and use
  `PanePrompt` for small prompts. A confirm can carry `checkbox: { label, checked?, onChange?, checkedDescription?,
checkedConfirmLabel? }` (Termix 26.11.3): keep the last `onChange` value and use it once the answer is yes.
- Every tab or panel sits in `PanelShell` (inside `PanelFrame` when it is a tab). Lists use `PanelList` and
  `ListRow`, add with `AddButton`, forms end with `FormFooter`, empty lists show `EmptyState`, loading shows
  `LoadingState`, and "not installed" or "no access" shows `NoticePanel`.
- A sidebar panel's toolbar is `PanelToolbar`: search, your icon buttons (sort, filter, a `...` menu) and an
  icon only add button on one row. Put anything that needs its own line, like a target picker, in `below`.
- The tile look: page content sits edge to edge on the page background, with one line between sections and
  no gaps, padding or card fill around them. The body of a `PanelShell` has no padding. Stack sections with
  `TileStack` (or `TileColumn` when cards sit deeper), put numbers and small cards in a `TileWall` of
  `StatTile` or `MetricCard`, and use `TileFrame` for a titled section. Cards drop their own box inside
  these. Forms keep `PANEL.body` padding inside their section. An `InlineView` form made of `SectionCard`s
  takes `stacked`.
- Page views go in `PanelShell`'s `tabs` band as a `TabStrip`. `Segmented` is for filters and view modes and
  keeps its natural width, never stretched across the pane. A page with many sections uses `SideNav` on the
  left. Put the refresh button in the header with `RefreshButton`, and the docs link with the `docs` prop.
- Toolbars: search, filters and buttons go in `PanelShell`'s `toolbar` slot, or in a `ToolbarBand` for a second
  row. Both make every control in the row 32px, so a `size="sm"` button lines up with a search box. Use
  `ToolbarSelect` for a small select there, never a native `<select>`. Don't build your own row with its own
  padding.
- Padding: loose content in a page body (a hint, a single field) takes `PANEL.body`. A `SectionCard` body uses
  `PANEL.section` for its fields.
- Headers have no background. Label a group with `GroupHeading`, never a row with `bg-muted`.
- Sub views: a detail or edit view opens as an `InlineView`, which has the one back button. Anywhere else use
  `BackButton` in `PanelShell`'s `leading` slot. Never make a smaller back button.
- Save and Add always sit pinned at the bottom: pass `FormFooter` to `InlineView` or `PanelShell` as `footer`.
  Inside a tab body, wrap the form in `<PanelShell chrome={false} footer={...}>`.
- Loading: `LoadingState` for anything still loading (`compact` in cards and rows). A spinner on its own is
  only for a button or an activity like "working".
- Config and log editors fill the rest of the view: `TextAreaField fill`, or `min-h-0 flex-1` on a log, never a
  fixed number of rows or a `max-h-[60vh]`.
- Host rows have no status dots from Termix 27.1: the name turns green when open and fades when offline.
  `registerHostBadge({ useDot })` is still accepted and draws nothing, so show problems on your own page.
- `termix-plugin validate` lists drift from these rules under `ui`. They are warnings, so fix what applies.
- States and data: `StatusBadge` and `StatusDot` (pass a state like "running" and the color follows),
  `InfoGrid` for label and value pairs, `DataTable` for a plain table, `Pager` and `usePaged` under long lists.
- Tile pages use `TileGrid` with `TileFrame` around each tile and `TilePicker` beside it while editing. Slots are
  `{ id, x, y, w, h }` on 12 columns (`h` null for the natural height); save them where your plugin keeps
  preferences and run saved ones through `sanitizeTiles`. Add with `appendTile`. While editing, show
  `TileEditBar` over the grid. Needs Termix 26.11.1.
- A dashboard card with `entries` can be placed many times: each entry has a title, a group and a `config` the
  card gets back as `config` (save changes with `setConfig`, keep it small). Operations Center uses this for
  status and action tiles.
- Card grids use `DataView` with `ViewToggle` (the cards share lines like a `TileWall`). Pass `columns` and `onColumns` to `ViewToggle` and the same
  value as `size` to `DataView`, so users can pick Auto (as many as fit) or a fixed number of cards per
  row. `usePluginPanelView` keeps the choice as `columns`. Older Termix versions ignore both props.
- Forms: `TextField`, `NumberField`, `SelectField`, `SwitchRow`, `SecretField`, `SettingRow` and friends.
- Host sessions use `ConnectionGate` for the whole connect flow (host keys, TOTP, passphrases, errors).
- Mobile: check `useIsMobile()` and give small screens a layout that works. The desktop app always uses the
  desktop layout.
- Tailwind classes work. `build` compiles the ones you use against Termix's theme.
- Link to your docs with `DocsLink` or `PanelShell`'s `docs` prop, never a hard coded URL.

## Settings

Declare them in `contributes.settings` and Termix draws the form, stores values, encrypts secrets and
checks saves. You don't build settings UI.

- Scopes: `admin` (for everyone), `user` (each person), `host` (a section in the host editor, with an
  `enableKey` switch first).
- Types: `boolean`, `string`, `number`, `select`, `multiselect`, `secret`, `textarea`, `json`, `custom`.
- Options: `labelKey`, `descriptionKey`, `placeholderKey`, `default`, `options`, `min`, `max`, `requires`,
  `group`, `permission`, `hidden`, `component`. `permission` is checked on every write: the editor, host imports,
  bulk edits, host defaults and sync.
- `contributes.settings.host.enablePermission` limits who may flip the host switch, the same way (API 1.17,
  core 26.11.1+). Without it anyone with host edit can.
- Read: `ctx.settings.get(key)`, `getUser(userId, key)`, `getHost(hostId, key)`. Write: `set`, `setHost`.
  React: `ctx.settings.onChange`. Check: `ctx.settings.onValidate("admin", values => ({ key: "message" }))`.
- Frontend: `useSettings("user")` gives values and `save`.
- The host editor has a simple and an advanced view. Generated host sections and your own sections show only in
  advanced. Register a section with `simple: true` when most hosts change it (a protocol's login, the terminal
  look), and read the `advanced` prop to hold back its rarer fields until advanced is on (SDK 2.10.0, core
  26.11.2+).

Prefer settings to environment variables. Use an env var only for something needed before Termix starts.

## Permissions

Declare short names in `contributes.permissions`. Termix registers them as `<id>.<name>`. `defaultRoles`
gives them to the built in `admin` and `user` roles on first install. You can't claim a core group
(`hosts`, `credentials`, `admin`) or another plugin's. Labels are locale keys.

## Translations

Every string goes in `locales/en.json`, nested by area. Manifest keys (`titleKey`, `labelKey`) and `t()`
read it from your own namespace. Unknown keys fall back to Termix's shared strings like `common.save`.
Plurals use `_one` and `_other` with `t("hosts", { count })`. Other languages go in
`locales/translated/<code>.json` (like `de_DE.json`) with the same keys. Keep `{{placeholders}}` as they are.
Untranslated strings show in English.

Termix shows your plugin's name and description in the plugin manager, the setup picker and settings.
Put them in `locales/en.json` as `plugin.name` and `plugin.description`, with the same text as `name` and
`description` in the manifest, so they get translated too. Without them, the English manifest text shows in
every language.

```json
{
  "plugin": {
    "name": "Host Metrics",
    "description": "Live CPU, memory, disk, network and GPU stats."
  }
}
```

## Docs

`docs/index.md` is the first page: what the plugin does in a sentence or two, how to turn it on, how to use
it. More pages sit next to it with `title` and `order` front matter. Plain Markdown, no MDX. Images go in
`docs/img/`.

Don't write by hand what is generated: features, settings, permissions, capabilities, env vars, services,
the API reference (from `@openapi`) and the changelog. Write short sentences in plain words and name
buttons exactly as the UI does.

## Auth and protocols

Login methods, second factors and SSH auth types need `auth:provide`, which is high risk and reviewed
closely. Declare ids in `contributes.auth` and register them with `ctx.auth.registerLoginMethod`,
`registerSecondFactor` or `registerSshAuthProvider`. Connection protocols go in `contributes.protocols`
and `app.registerHostProtocol`. Read https://docs.termix.site/develop/auth before starting one. A saved host's
login comes from `ctx.credentials.resolveHostProtocol`; a Quick Connect login can carry `credentialId`, which your
backend turns into a username and password with `ctx.credentials.resolveLogin` (Termix 26.11.3, `credentials:read`).

No plugin code runs on the sign in screen (Termix 26.11.2, plugin API 2.8). Termix draws each method from
what the backend registers:

- `kind: "redirect"`: a button per enabled instance from `describe()`.
- `kind: "form"` with `fields: [{ name, type: "text" | "password" | "code", labelKey, autocomplete? }]`: a
  form per instance; the values go to `verify` by name.
- `kind: "webauthn"` with `options(request, instanceId)` returning `{ publicKey, context }`: a passkey button.
  Termix runs the browser prompt and sends `{ ...context, response }` to `verify`. `placement: "inline"` draws
  it under the password form. A passkey method never counts as another way in when an admin turns password
  login off.
- An instance's `views` (`"password"`, `"external"`) picks which page of the sign in screen shows it.
- `logoutRedirect(session)` (Termix 26.11.3, SDK 2.11): when a user signs out of a session your method made,
  return an http(s) address to send the browser to, like the identity provider's sign out page, or null. It gets
  the login's `logoutClaims` and `baseUrl`. Termix waits at most 5 seconds and the desktop app ignores it.

A second factor takes `prompt`: `{ kind: "code", field, labelKey }` (one field), `{ kind: "fields", fields }`, or
`{ kind: "webauthn" }` (`challenge()` returns the request options, `verify` gets `{ response }`). The step up
prompt uses the same.

Your frame registers only the enrolment screen: `app.registerLoginMethod({ id, titleKey, enrollment })` and
`app.registerSecondFactorUI({ id, titleKey, enrollment })`. A `component` there throws. Passkey steps on those
screens (adding a key, a tap before removing one) are ceremonies: the backend registers
`ctx.auth.registerWebAuthnCeremony({ id, type: "create" | "get", options, finish })`, and the frame calls
`app.auth.webauthn(id, extra)` from a click. Termix asks your backend for the options under your plugin's id
only, runs the prompt and sends the answer to `finish`; the frame gets only what `finish` returns, so return
`{ ok, error }` rather than throwing. A closed prompt answers `{ ok: false, closed: true }`.

A login policy plugin (`auth:policy`) can sign the person out with `app.session.signOut()` and start the app
again with `app.session.reload()` (at most once every ten seconds), for idle time outs and once a required
second factor is set up. To show other plugins' enrolment screens, list `auth.enrollment` in
`contributes.uses` and render `AuthEnrollmentSections` from `/ui`.

To tie an external identity to an account that already exists, `ctx.auth.identities` has `list(userId)`,
`link(userId, { provider, subject, email })` and `unlink(userId, provider)` (Termix 26.11.1+). `link` refuses an
identity another account holds and `unlink` refuses to take away a user's last way to sign in. Both are audited.

Login rules need `auth:policy`. `ctx.auth.policy.provide({ evaluate, allowRememberDevice })` is asked at
every login with the user, the method, the device and every second factor (`ctx.auth.listSecondFactors()`
lists them too). `evaluate` returns `allowRememberDevice`, `maxSessionSeconds`, `idleTimeoutSeconds` and
`secondFactor` (`"always"` or `"new-device"`). The strictest answer from all plugins wins, and a throw
refuses the login. A user who must have a second factor but has none gets a session that can only set one
up, and `/users/me` reports `restriction: "second-factor-setup"`.

Every login also fires `internal.event` with `event: "user_login"` and `details` holding `username`,
`ipAddress`, `userAgent`, `methodId`, `deviceType` and `deviceInfo`, for things like new device notices.

Some admin changes can wait (Termix 26.11.2+). With the admin wait on and two or more admins, making an admin,
turning off password login, turning a sign in plugin off, or turning on or granting a plugin with dangerous
access answers HTTP 202 with `{ held: true, holdId, runsAt }` instead of applying. Check answers with
`isAdminHoldTicket` from `/ui` and say when it applies. `/ui` has `getAdminHoldSettings`,
`setAdminHoldMinutes`, `getAdminHolds` and `cancelAdminHold` for a page that manages it.

Sync is answered by one plugin. `sync:provide` is high risk: `ctx.sync.provide({ handle })` takes over every
request under `/sync` (an Express style handler, 404 when nothing provides it), and `ctx.sync.host` hands
over the neutral parts core keeps: the replica store (`replica`), the change feed and push applier
(`feed`), the linked server list (`links`, one per local user), desktop accounts (`accounts`), sessions
(`sessions`), host lookups, plugin mirroring and the proxy settings the desktop app needs. A test passes its
own `syncHost` to `createMockCtx`. An API key can ask `POST /users/ws-ticket/api-key` for a one minute
ticket that opens plugin sockets as its user, which is how one server opens sessions through another.

## Testing

```ts
// vitest.config.ts
import { pluginVitestConfig } from "@termix-ssh/plugin-sdk/vitest-preset";
export default pluginVitestConfig(import.meta.url);
```

Backend tests go in `tests/backend/` (Node), frontend tests in `tests/frontend/` (jsdom). Never next to the
source.

Backend, from `@termix-ssh/plugin-sdk/testing`:

```ts
const db = await createTestDb(pluginDir); // in memory SQLite, your migrations, stub users/ssh_data/roles
let router: Router | null = null;
const mock = createMockCtx({
  pluginId: manifest.id,
  manifest,
  capabilities: manifest.capabilities, // calls outside these throw, like the real thing
  db: db.database,
  router: () => (router = express.Router()),
  permissions: ["hello.use"], // leave out to allow everything
  sandbox: true, // the rules of a plugin process: plain data, declared schedules and events
});
await activate(mock.ctx);
mock.setActor("user-1");
```

`createMockCtx` also takes `hosts` and `services`. `createFakeContext()` is a looser double that skips the
capability checks. The template's `tests/backend/routes.test.ts` serves the router with Express and calls
it with `fetch`: start from it.

Frontend:

```tsx
import { renderWithApp } from "@termix-ssh/plugin-sdk/testing";
import * as plugin from "../../src/frontend/index.js";

const app = await renderWithApp(plugin, {
  api: { get: async () => ({ data: [] }) },
});
expect(app.registered.tabs()).toContain("hello");
```

Test every route, with and without the permission. Test that disable then enable works, and that the plugin
works when an optional dependency is missing.

## Security regression tests

A fix for a security advisory comes with a test named after the advisory, like
`tests/backend/GHSA-xxxx-xxxx-xxxx.test.ts`, that fails without the fix. Official releases run every such file
before signing and refuse to publish when one fails, is missing from the run, or skips, focuses or marks a test
(`.skip`, `.only`, `.todo`, `.skipIf`, `.runIf`, `.fails`). The same release gate runs osv-scanner, zizmor, the
authorization table below and a check for new high or critical CodeQL alerts.

## Authorization table

`authz.json` at the repo root says who may call each route and socket. The shared plugin CI boots the newest
core with your plugin, makes a set of callers and calls every entry as each of them:

- no login, an expired login, a signed out login, a login still waiting for its second factor, a login that
  must set up a second factor first, and a share link guest
- a user with no permissions, another user, one user per host share level (connect, view, edit, manage),
  the owner, an admin, and API keys scoped to operations

A route your plugin serves with no entry fails the run, and so does an entry for a route that is gone. Write
what the route should allow, not what it happens to do. Each entry is short and the rest is worked out:

```json
{
  "seed": [
    {
      "as": "owner",
      "method": "POST",
      "path": "/plugin-api/hello/notes",
      "body": { "title": "authz-own-note" },
      "capture": { "hello.note": "note.id" }
    }
  ],
  "routes": {
    "GET /plugin-api/hello/notes": {
      "access": "user",
      "permission": "hello.use",
      "filtered": true
    },
    "GET /plugin-api/hello/notes/:id": {
      "access": "user",
      "permission": "hello.use",
      "resource": { "kind": "own", "fixture": "hello.note" },
      "params": { "id": "hello.note" }
    },
    "POST /plugin-api/hello/hosts/:hostId/run": {
      "access": "user",
      "permission": "hello.use",
      "resource": { "kind": "host", "min": "edit" },
      "body": { "command": "uptime" },
      "destructive": true
    },
    "WS /plugin-ws/hello/live": {
      "access": "user",
      "resource": { "kind": "host", "min": "connect" },
      "send": [{ "type": "connect", "data": { "hostId": "{{host}}" } }],
      "refuseReply": "Host not found"
    }
  }
}
```

- `access`: `public`, `user` or `admin`. Any non public entry must refuse every bad login.
- `permission`: what the route requires. One the plain user role lacks means only admins get in.
- `resource`: whose thing the route touches. `host` and `folder` follow share levels (`min`), `credential` is
  `use` or `manage`, anything else is the owner's alone. Another user must get 401, 403 or 404.
- `seed` makes the owner's rows first; `capture` names them for `params` and `{{name}}` in bodies. Give the
  owner's rows names starting with `authz-own-`: a `filtered` list may answer other users with 200, but never
  with anything holding that marker.
- A refused caller that gets 400 fails: the body never reached the check, so give the entry a `body`.
- `destructive` writes are never called as an allowed caller. Writes are only checked for refusals unless
  `callAllowed` is set.
- `allowed: "any"` skips the allowed side when there is no test data (needs a real device, desktop only);
  say why in `note`. Refusals are still checked.

Every field is in `scripts/authz/authz.schema.json` in the core repo. Run it locally from a core checkout next
to your plugin, after `npm run build:backend:core` there and `npm run build` here:

```bash
node ../Termix/scripts/authz/run.mjs --no-core --plugin . --local-plugin . --local-plugins ../Plugins
```

## Running it on a server

1. You need Node 24 and a Termix server (26.10 or newer) you are an admin on. A local Docker one is fine.
2. In Termix, open Settings, General and turn on Plugin developer mode.
3. Make an API key in Settings, API keys.
4. Run `npx termix-plugin dev --server http://localhost:30001 --key tmx_...` (or set `TERMIX_SERVER_URL`
   and `TERMIX_API_KEY`). It builds, installs and reinstalls on every save. Reload the page for frontend
   changes. `--once` installs once.

Or `npm run build && npm run pack` and install the `.tmxplug` from Plugins, Install from file. Dev installs
are marked unverified. You can't use the id of a plugin that ships with Termix, and a registry copy of the
same plugin must be uninstalled first.

## Releasing

Plugins use semver. Work happens on a `dev-X.Y.Z` branch made from `main`, named after the version it will
ship as. `main` only changes when a stable release merges a dev branch into it.

`CHANGELOG.md`, newest first, no `## Unreleased` section and no dates:

```md
# Changelog

## 1.1.0

### Added

- A wave button in the terminal toolbar

### Fixed

- Notes keep their order after a restart
```

Sections: `### Added`, `### Changed`, `### Fixed`, `### Removed`, `### Deprecated`, `### Security`.
`termix-plugin changelog --version 1.1.0` prints one version's notes.

Run the Release workflow by hand from the dev branch on GitHub:

| Choice  | What it does                                                                      |
| ------- | --------------------------------------------------------------------------------- |
| stable  | Tests, builds and publishes `X.Y.Z`, merges the branch into `main` and deletes it |
| beta    | Publishes `X.Y.Z-beta.N`, N counts up on its own                                  |
| dry-run | Builds and packs, publishes nothing                                               |

Releases are immutable. The workflow makes a draft, uploads the `.tmxplug`, then publishes, and after that
the tag and files can't change. A version that already has a release is refused, so a fix is a new version.
Turn on immutable releases in the plugin repo settings.

No secrets are needed. The workflow records GitHub build provenance for the `.tmxplug` and uploads it next
to the file as `.tmxplug.sigstore.json`, which Termix checks at download. The run summary shows the `sha256`
for a registry submission. If a dev branch changes `.github/workflows`, add a
`TERMIX_PAT` secret (a token with `repo` and `workflow` scopes). To also sign with your own key, set
`TERMIX_PLUGIN_SIGNING_KEY`. Keep `.github/workflows/release.yml` as the template has it: the community
registry checks provenance from it.

CI also lints your workflows with zizmor and fails on high severity findings, like an action not pinned to a
full commit SHA or an `${{ }}` value inside a `run:` line (pass it through `env:` instead). Termix-SSH
workflows may stay on `@main`. Add `.github/zizmor.yml` to change the rules.

Before it installs anything, CI checks `package-lock.json`: every package must come from registry.npmjs.org over
https with a sha512 integrity hash, and osv-scanner fails the run on a known vulnerability that already has a fixed
version. Update the lockfile, or add an `overrides` entry in `package.json` when a dependency pins the old version.
A vulnerability with no fix yet is only a warning. If one does not affect your plugin, ignore it in
`osv-scanner.toml` next to the lockfile with a `reason` and an `ignoreUntil` date. CI and the release then run
`npm ci --ignore-scripts`, so package install scripts don't run. Your own `postinstall` still runs. Only `better-sqlite3`, `node-pty` and
`@serialport/bindings-cpp` get their install step back through `npm rebuild`. The template's
`.github/dependabot.yml` keeps npm packages and actions current: it waits 3 days after a release, groups minor and
patch updates into one weekly PR, and gives each major its own PR. Security updates come right away.

## Submitting to the community registry

Before you submit:

- The repo is public with an open source license, made from the template or using its `release.yml`.
- `npm test`, `npm run typecheck`, `npm run validate` and `npm run build` pass.
- The `id` isn't used by an official plugin or another submission.
- `name`, `description`, `author`, `repository` (your repo) and `docs` (or a README that explains use) are
  set.

Then release a stable or beta version and fork https://github.com/Termix-SSH/Termix-Registry. Add
`community/plugins/<id>.json`:

```json
{
  "$schema": "../../community-submission-schema.json",
  "id": "my-plugin",
  "repository": "https://github.com/you/termix-plugin-my-plugin",
  "maintainers": ["your-github-username"],
  "versions": [
    { "version": "1.0.0", "sha256": "<from the release run summary>" }
  ]
}
```

Open a pull request. The Check submission job downloads the `v<version>` release and checks the `sha256`,
that the manifest inside has your id, version and repo, that it has build provenance from the release
workflow, and that you are a maintainer. Then a person reviews the source at the tag and merges it. The
registry signs it with the community key and lists it a few minutes later.

Reviewers check that:

- The source does what the name and description say, and nothing else.
- Nothing is obfuscated or minified, and no code is downloaded and run at runtime.
- There are no network calls, tracking or telemetry the user didn't ask for.
- Capabilities and permissions are the fewest needed.
- `package.json` scripts and dependencies don't fetch or run anything unexpected at install or build.
- Secrets are only used for what the plugin is for.
- The name and icon don't pretend to be an official plugin.

Every version needs its own PR that adds it to the top of `versions`. Releases are immutable, so a fix
is always a new version. Admins see the plugin once they turn on the community
registry in Plugins, Registries.

To run your own registry instead, see https://docs.termix.site/develop/registries.

## termix-plugin CLI

| Command                        | What it does                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| `build`                        | Bundle `dist/backend.js`, `dist/frontend.js`, workers, CSS, locales, migrations, `openapi.json` |
| `validate`                     | Check the manifest, its files, migrations for every database, the changelog and `package.json`  |
| `test`                         | Apply patches, run Vitest                                                                       |
| `migrations`                   | Write a migration per database from `tables.ts`. `--check` fails when one is missing            |
| `openapi`                      | Write `dist/openapi.json` from `@openapi` blocks                                                |
| `pack`                         | Validate, then write `<id>-<version>.tmxplug`. `--out <dir>`                                    |
| `sign <file>`                  | Sign a `.tmxplug` with `TERMIX_PLUGIN_SIGNING_KEY`                                              |
| `verify <file> --key <base64>` | Check a `.tmxplug` against its `.sig`                                                           |
| `keygen`                       | Write a new signing key pair. `--out <dir>`                                                     |
| `changelog`                    | Print one version's notes. `--version x.y.z`                                                    |
| `patch`                        | Apply the plugin's dependency patches (`build` and `test` do this too)                          |
| `dev`                          | Build, pack and install on a server, again on every change. `--server`, `--key`, `--once`       |

## What stays stable

Frames run on a frozen plugin kit that ships inside Termix, not on core's own screens. Core can change its
look and code without breaking your screens, and the kit only changes on purpose.

`stable-api.json` in the SDK package lists everything a plugin can rely on: every `ctx` and `app` member and its
shape, every bridge message, every `/ui` export, the theme tokens, and the service ids, slots, `uses` ids,
actions and extensions core promises. Termix checks it on every change. Nothing in it is removed or changed
without a `deprecations` entry in that file at least 6 months ahead, with the date it goes and what to use
instead. A security fix is the only exception.

Additions can come in any SDK release. When you need something new, guard it
(`typeof app.x === "function"`) or raise `engine.termix`.

## SDK entry points

| Import                                                               | What it is                                                                                     |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `@termix-ssh/plugin-sdk/backend`                                     | `PluginContext` and the backend types                                                          |
| `@termix-ssh/plugin-sdk/frontend`                                    | `TermixApp`, `TabProps` and the hooks                                                          |
| `@termix-ssh/plugin-sdk/ui`                                          | The UI kit, served by Termix at runtime                                                        |
| `@termix-ssh/plugin-sdk/db`                                          | `defineTable` and column builders                                                              |
| `@termix-ssh/plugin-sdk/manifest`                                    | `PluginManifest` type and manifest checks                                                      |
| `@termix-ssh/plugin-sdk/capabilities`                                | The capability catalog                                                                         |
| `@termix-ssh/plugin-sdk/operations`                                  | Types, input checks and JSON Schema for declared actions                                       |
| `@termix-ssh/plugin-sdk/settings`                                    | Settings field validation                                                                      |
| `@termix-ssh/plugin-sdk/testing`                                     | `createMockCtx`, `createTestDb`, `renderWithApp`, `createFakeContext`                          |
| `@termix-ssh/plugin-sdk/vitest-preset`                               | `pluginVitestConfig`                                                                           |
| `@termix-ssh/plugin-sdk/host-commands`                               | OS detection, package manager and sudo helpers over ssh2                                       |
| `@termix-ssh/plugin-sdk/host-scripts`                                | Docker, metrics, systemd and journal command builders and parsers, scripts sent to `bash -s`   |
| `@termix-ssh/plugin-sdk/ssh-certs`                                   | `applyCertificateAuth()` for certificate based SSH auth                                        |
| `@termix-ssh/plugin-sdk/ssh-keys`                                    | `generateSshKeyPair()`, `detectSshKeyType()`, `publicKeyFromPrivate()`, `validateSshKeyPair()` |
| `@termix-ssh/plugin-sdk/net-guard`                                   | `resolveTarget()`, `pinnedLookup()`, `isPrivateAddress()` for sockets you open yourself        |
| `@termix-ssh/plugin-sdk/desktop`                                     | The desktop app bridge, typed. Check it exists before use                                      |
| `@termix-ssh/plugin-sdk/openapi`                                     | `buildOpenApi()`                                                                               |
| `@termix-ssh/plugin-sdk/changelog`                                   | Changelog parsing and checks                                                                   |
| `@termix-ssh/plugin-sdk/docs`                                        | Docs link and env var helpers                                                                  |
| `@termix-ssh/plugin-sdk/ddl`, `@termix-ssh/plugin-sdk/table-builder` | Table to SQL and Drizzle mapping. You rarely need these                                        |

## Capabilities

| Capability               | Risk     | What it allows                                                |
| ------------------------ | -------- | ------------------------------------------------------------- |
| `credentials:read`       | critical | Read stored secrets for hosts the user can reach              |
| `system:tls`             | critical | Replace the HTTPS certificate, answer CA domain checks        |
| `ssh:connect`            | high     | Run any command on hosts, with the user's access              |
| `process:spawn`          | high     | Run programs on the Termix server                             |
| `users:write`            | high     | Add users and change their roles                              |
| `users:impersonate`      | high     | Act as another user, or get a session for them, audited       |
| `db:core-refs`           | high     | Query core users, roles and hosts tables (read only)          |
| `auth:provide`           | high     | Add login methods, second factors, SSH auth types             |
| `auth:policy`            | high     | Set login rules: idle timeout, session length, 2FA            |
| `sync:provide`           | high     | Run sync: answer every /sync request                          |
| `device:serial`          | high     | Open serial and USB ports on the server                       |
| `network:sockets`        | high     | Open its own listeners and connections, outside Termix checks |
| `desktop:local`          | high     | Use the user's own computer, desktop app only                 |
| `hosts:export`           | high     | Export hosts with their saved logins                          |
| `notify:hub`             | high     | Receive every alert (the alerts hub only)                     |
| `operations:invoke`      | high     | Run other plugins' declared actions, listed in `invokes`      |
| `operations:approve`     | high     | Decide which actions need a person                            |
| `ui:layout`              | high     | Replace the whole app layout                                  |
| `hosts:write`            | medium   | Add and edit hosts                                            |
| `hosts:status-provide`   | medium   | Be the source of host status dots                             |
| `hosts:activity-provide` | medium   | Be the source of the recent activity list                     |
| `ssh:transport`          | high     | Carry SSH connections for hosts it claims over its own stream |
| `hosts:lock`             | medium   | Make hosts it manages read only for everyone else             |
| `hosts:connect-policy`   | high     | Allow, deny or ask for approval before sessions open          |
| `network:probe`          | medium   | Check that a host answers on a TCP port, look up a host name  |
| `credentials:use`        | medium   | Connect with saved credentials without seeing them            |
| `credentials:write`      | medium   | Save new credentials                                          |
| `network:outbound`       | medium   | Outbound HTTP through `ctx.fetch`                             |
| `network:serve`          | medium   | HTTP routes and sockets                                       |
| `network:broadcast`      | medium   | Local network broadcasts, like Wake-on-LAN                    |
| `users:read`             | medium   | Usernames, roles and UI language                              |
| `events:core`            | medium   | Listen to core events                                         |
| `notify:send`            | medium   | Send alerts                                                   |
| `operations:provide`     | medium   | Offer declared actions and events                             |
| `audit:read`             | medium   | Read the audit log                                            |
| `desktop:window`         | medium   | Open windows in the desktop app                               |
| `hosts:read`             | low      | Read hosts the user can see                                   |
| `db:own`                 | low      | Your own tables                                               |
| `kv:own`                 | low      | Small key value state                                         |
| `files:own`              | low      | Your own folder on disk                                       |
| `secrets:own`            | low      | Your own encrypted secrets                                    |
| `config:secrets`         | high     | Read env variables and files on the server, not Termix's keys |
| `settings:read-core`     | low      | Read Termix server settings                                   |
| `plugins:read`           | low      | See installed plugins                                         |
| `ui:surface`             | low      | Add tabs, panels and settings                                 |
| `ui:theme`               | low      | Add color themes, CSS only                                    |

An update that adds a capability waits for an admin to approve it.

## Common mistakes

- Tests fail after `npm install`: usually a missing devDependency (`@testing-library/dom`, `jsdom`,
  `better-sqlite3`) or a newer TypeScript major pulled in by another package. Pin `typescript` to the
  template's range.
- `hello-world`, `hello_world` or `Hello World` left over from the template in `package.json`, locales,
  index names, API paths, tab ids or tests.
- Changed `tables.ts` without running `npm run migrations`, or kept the template's `migrations/` folder
  after renaming the id. Delete it and run `npm run migrations` once on a fresh plugin.
- A rail item or tab id that isn't declared in `contributes`.
- A string typed straight into JSX instead of `t()`.
- Forgetting `await ctx.db.persist()` after a write.
- Frontend changes not showing during `dev`: reload the page.
- An id clash with an official plugin: dev installs and registry submissions are refused.

## Where to look next

- Docs: https://docs.termix.site/develop
- Official plugins are all open source and built the same way. Plugin-Workspaces is a small one to start
  from, Plugin-Docker runs commands on hosts, Plugin-Snippets offers a service, Plugin-Automations uses
  services, Plugin-SSO and Plugin-TOTP add sign in, Plugin-Vault adds an SSH auth type and
  Plugin-Remote-Desktop adds a protocol. All at https://github.com/Termix-SSH.
- Help: the Discord at https://discord.gg/jVQGdvHDrf. SDK bugs go in
  https://github.com/Termix-SSH/Termix/issues.
