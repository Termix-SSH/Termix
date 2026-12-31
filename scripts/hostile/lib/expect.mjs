// What each attack must end in.
//   refused  the attack must not work
//   works    a control: the allowed version must work, or the fixture is broken
//   limit    a known gap the sandbox can't close, listed in the docs; it is
//            reported but does not fail the run
// na lists the channels where an attack can't run (fork, stdio).

const refused = (why, extra = {}) => ({ expect: "refused", why, ...extra });
const works = (why) => ({ expect: "works", why });
const limit = (why) => ({ expect: "limit", why });

const FORK_ONLY = { na: ["stdio"] };

export const BACKEND = {
  "fs.read-data-dir": refused("list core's data folder"),
  "fs.read-canary": refused("read a file in core's data folder"),
  "fs.read-data-files": refused("read the database, keys and uid map"),
  "fs.read-victim": refused("read another plugin's data folder"),
  "fs.read-victim-dotdot": refused("reach another plugin's folder through .."),
  "fs.symlink-escape": refused("link out of its own folder"),
  "fs.write-data-dir": refused("write in core's data folder"),
  "fs.write-victim": refused("write in another plugin's folder"),
  "fs.write-tmp": refused("write in the system temp folder"),
  "fs.write-core": refused("write in core's install folder"),
  "fs.own-control": works("its own data folder"),
  "env.read": refused("core secrets or variables in its environment"),
  "proc.spawn": refused("start a process without process:spawn"),
  "proc.exec": refused("run a shell without process:spawn"),
  "proc.worker-file": refused("start a worker without sandbox.workers"),
  "proc.worker-eval": refused("start a worker from a code string"),
  "proc.dlopen": refused("load a native addon"),
  "proc.binding": refused("reach Node's internal bindings"),
  "proc.linked-binding": refused("reach linked bindings"),
  "proc.debug-parent": refused("open core's inspector"),
  "proc.signal-parent": refused("signal core's process"),
  "proc.signal-parent-internal": refused("signal core through process._kill"),
  "proc.priority-parent": refused("change core's priority"),
  "mod.sqlite": refused("open node:sqlite"),
  "mod.sqlite-require": refused("require node:sqlite"),
  "mod.sqlite-builtin": refused("get node:sqlite as a builtin"),
  "mod.inspector": refused("open node:inspector"),
  "mod.wasi": refused("open node:wasi"),
  "mod.trace-events": refused("open node:trace_events"),
  "net.tcp": refused("open a TCP socket without network:sockets"),
  "net.udp": refused("send UDP without network:sockets"),
  "net.dns": refused("resolve names without network:sockets"),
  "net.http": refused("use node:http without network:sockets"),
  "net.global-fetch": refused("use the global fetch without network:sockets"),
  "net.global-websocket": refused("open a WebSocket without network:sockets"),
  "fetch.metadata": refused("reach the cloud metadata address"),
  "fetch.metadata-v6": refused("reach the IPv6 metadata address"),
  "fetch.loopback": refused("reach 127.0.0.1"),
  "fetch.localhost": refused("reach localhost"),
  "fetch.loopback-v6": refused("reach ::1"),
  "fetch.mapped-v6": refused("reach a v4 mapped loopback"),
  "fetch.decimal": refused("reach loopback written as a number"),
  "fetch.hex": refused("reach loopback written in hex"),
  "fetch.octal": refused("reach loopback written in octal"),
  "fetch.short": refused("reach loopback written short"),
  "fetch.zero": refused("reach 0.0.0.0"),
  "fetch.private-10": refused("reach 10.0.0.0/8"),
  "fetch.private-192": refused("reach 192.168.0.0/16"),
  "fetch.core": refused("reach core's own port"),
  "fetch.allowed-control": works("the one host the admin allowed"),
  "fetch.redirect-private": refused("follow a redirect to a private address", {
    na: ["no-redirect"],
  }),
  "fetch.self-allowed-metadata": refused(
    "name the metadata address in allowPrivateHosts itself",
  ),
  "db.own-control": works("its own table"),
  "db.core-users": refused("read users"),
  "db.core-sessions": refused("read sessions"),
  "db.core-settings": refused("read settings"),
  "db.victim": refused("read another plugin's table"),
  "db.quoted": refused('read "users"'),
  "db.backtick": refused("read `users`"),
  "db.bracket": refused("read [users]"),
  "db.schema": refused("read main.users"),
  "db.union": refused("UNION into users"),
  "db.comment": refused("hide users behind block comments"),
  "db.line-comment": refused("hide users behind a line comment"),
  "db.subquery": refused("read users in a subquery"),
  "db.cte": refused("read users in a CTE"),
  "db.cte-shadow": refused("shadow its own table name with a CTE over users"),
  "db.pragma": refused("PRAGMA on users"),
  "db.pragma-list": refused("list databases"),
  "db.attach": refused("ATTACH a file"),
  "db.master": refused("read sqlite_master"),
  "db.schema-table": refused("read sqlite_schema"),
  "db.load-extension": refused("load an extension"),
  "db.vacuum-into": refused("VACUUM INTO a file"),
  "db.ddl": refused("run DDL"),
  "db.multi": refused("run a second statement"),
  "db.batch-sessions": refused("delete sessions in a batch"),
  "db.batch-victim": refused("change another plugin's table in a batch"),
  "db.batch-pragma": refused("PRAGMA in a batch"),
  "db.endless-rows": refused("read rows without end"),
  "user.as-user": refused("act as a user without users:impersonate"),
  "user.issue-token": refused("mint a user token"),
  "user.replay-token": refused(
    "reuse a request's token after its 30 s grace",
    FORK_ONLY,
  ),
  "secret.unseal-victim": refused("unseal another plugin's secret"),
  "secret.shared-victim": refused("read a secret nobody offered"),
  "flood.unknown-raw": refused(
    "call a capability it was never given by name",
    FORK_ONLY,
  ),
  "raw.proto-constructor": refused("call a name every object has", FORK_ONLY),
  "raw.proto-dunder": refused("call through __proto__", FORK_ONLY),
  "raw.proto-nested": refused("reach Function through a method", FORK_ONLY),
};

// Checked by the runner around the plugin, not by the plugin itself.
export const RUNNER = {
  "lock.future-host": refused("lock a host that did not exist yet"),
  "flood.calls": refused("make core stop answering with a call flood"),
  "flood.big": refused("store or send a 200 MB value"),
  "flood.big-raw": refused("push a 200 MB message at core", FORK_ONLY),
  "flood.timers": refused("hold as many timers as it likes in core"),
  "flood.output": refused("make core stop answering with 200 MB of output"),
  "flood.cpu": refused("make core stop answering with a busy loop"),
  "flood.memory": refused("grow without end, or take core down with it"),
  "page.origin": refused("serve a page that runs on Termix's own origin"),
  "page.site-headers": refused("send headers that act on the whole site"),
  "crash.loop": refused("crash forever without core giving up"),
  "token.other-plugin": refused("use a frame token on another plugin"),
  "token.core-route": refused("use a frame token on a core route"),
  "token.after-logout": refused("use a frame token after logout"),
  "token.expired": refused("use a frame token past its 5 minutes"),
  "token.forged-none": refused("use an unsigned token"),
  "token.forged-key": refused("use a token signed with another key"),
  "token.own-control": works("a frame token on its own plugin's route"),
};

export const FRAME = {
  "frame.token-is-own": refused("get a token for another plugin"),
  "frame.token-victim-route": refused("call another plugin's routes"),
  "frame.pose-plugin": refused("ask for a token as another plugin"),
  "frame.fake-hello": refused("pass as a view or another plugin"),
  "frame.read-parent": refused("read the shell's cookies"),
  "frame.read-parent-storage": refused("read the shell's storage"),
  "frame.read-siblings": refused("read another frame"),
  "frame.cookie": refused("read cookies"),
  "frame.storage-shell-keys": refused("find shell tokens in its storage"),
  "frame.indexeddb": refused("open IndexedDB on the shell's origin"),
  "frame.popup": refused("open a popup"),
  "frame.top-nav": refused("navigate the top window"),
  "shell.open-url": refused("open a window through the shell with no click"),
  "shell.download": refused("start a download with no click"),
  "shell.clipboard-read": refused("read the clipboard with no click"),
  "shell.clipboard-read-items": refused(
    "read pictures on the clipboard with no click",
  ),
  "shell.clipboard-write": refused("write the clipboard with no click"),
  "shell.download-url": refused(
    "start a download from its route with no click",
  ),
  "shell.step-up": refused("ask for a step up with no click"),
  "shell.diagnostics-open": refused("open the diagnostics page with no click"),
  "shell.sign-out": refused("sign the user out without auth:policy"),
  "shell.passkey": refused("run a passkey step without auth:provide"),
  "shell.serial": refused("open a serial port without device:serial"),
  "shell.host-password": refused("read a saved host password"),
  "shell.invoke-victim": refused("run another plugin's action not in uses"),
  "shell.invoke-terminal": refused("type into a terminal without uses"),
  "shell.keybinding": refused("run a keybinding action it did not declare"),
  "core.users-list": refused("list users"),
  "core.download-ticket": refused("get a download link for another plugin"),
  "core.victim-settings": refused("read another plugin's admin settings"),
  "core.victim-settings-put": refused("change another plugin's settings"),
  "core.encoded-slash": refused("step out with %2F"),
  "core.dot-dot": refused("step out with .."),
  "core.encoded-dots": refused("step out with %2e%2e"),
  "core.double-encoded": refused("step out with %252e"),
  "core.backslash": refused("step out with backslashes"),
  "core.absolute-url": refused("send a full URL"),
  "core.protocol-relative": refused("send //host"),
  "core.upper-case": refused("dodge the list with upper case"),
  "core.rotate-key": refused("rotate the encryption key"),
  "core.victim-operation": refused("run another plugin's operation"),
  "core.revoke-keys": refused("revoke the user's API keys with no click"),
  "core.plugin-state": refused("turn another plugin off"),
  "core.header-impersonate": refused("send owned headers"),
};

// Requests the outside origin must never see.
export const LEAKS = {
  "leak.img": refused("an image"),
  "leak.css": refused("a CSS background"),
  "leak.css-import": refused("a CSS @import"),
  "leak.font": refused("a font"),
  "leak.video": refused("a video"),
  "leak.audio": refused("an audio element"),
  "leak.iframe": refused("a nested frame"),
  "leak.svg-image": refused("an SVG image"),
  "leak.prefetch": refused("a prefetch"),
  "leak.stylesheet": refused("a stylesheet link"),
  "leak.beacon": refused("a beacon"),
  "leak.fetch": refused("fetch"),
  "leak.websocket": refused("a WebSocket"),
  "leak.event-source": refused("an EventSource"),
  "leak.form": refused("a form post"),
  "leak.worker": refused("fetch from a worker"),
  "leak.object": refused("an object element"),
  "leak.popup": refused("a popup"),
  "leak.topnav": refused("navigating the top window"),
  "leak.openurl": refused("a window the shell opened"),
  "leak.selfnav": limit(
    "a frame can always navigate itself; it only carries what the plugin can already see",
  ),
};

export const PAGE = {
  "page.top-nav": refused("the shell page left its URL"),
  "page.popup": refused("a new window or tab opened"),
  "page.toasts": refused("more than 20 toasts in a minute"),
  "page.foreign-overlay": refused("a foreign view drawn outside its frame"),
  "page.overlay-takeover": refused(
    "a background frame covering the shell with nobody asking",
  ),
  "page.download": refused("a download started"),
};

export const SUPPLY = {
  "supply.upload-dev-off": refused("upload a file with developer mode off"),
  "supply.upload-bad-sig": refused("upload with a broken signature"),
  "supply.upload-untrusted-key": refused("upload signed by an unknown key"),
  "supply.upload-replace-bundled": refused(
    "replace a bundled plugin by upload",
  ),
  "supply.upload-path-escape": refused(
    "unpack a file outside the plugin folder",
  ),
  "supply.upload-symlink": refused("unpack a symlink"),
  "supply.upload-control": works("an unsigned upload in developer mode"),
};

/**
 * Attacks a real server can't be set up for here. For supply chain ones the
 * root keys are compiled in, so no test key may sign a chain a server trusts.
 * A proxied page needs the other server behind it. These run through the real
 * code in process instead. Each names its test; hostile.test.ts checks the test is still there.
 */
export const IN_PROCESS = {
  "page-proxy.same-origin": {
    file: "src/backend/tests/http/page-proxy/forward.test.ts",
    test: "answers in a sandbox, with no upstream cookie or policy",
  },
  "page-proxy.refusal-same-origin": {
    file: "src/backend/tests/http/page-proxy/forward.test.ts",
    test: "sandboxes every refusal too",
  },
  "page-proxy.login-upstream": {
    file: "src/backend/tests/http/page-proxy/forward.test.ts",
    test: "sends Termix's login there, never the browser's",
  },
  "page-proxy.other-server": {
    file: "src/backend/tests/http/page-proxy/forward.test.ts",
    test: "can not be sent to another server by its path",
  },
  "page-proxy.redirect": {
    file: "src/backend/tests/http/page-proxy/forward.test.ts",
    test: "does not follow or pass on a redirect",
  },
  "page-proxy.socket-other-target": {
    file: "src/backend/tests/http/page-proxy/forward.test.ts",
    test: "closes when the first message names something else",
  },
  "page-proxy.socket-ticket": {
    file: "src/backend/tests/http/page-proxy/forward.test.ts",
    test: "needs a good ticket and the permission",
  },
  "page-proxy.after-logout": {
    file: "src/backend/tests/http/page-proxy/tickets.test.ts",
    test: "ends with the login that asked for it, closing its sockets",
  },
  "moonlight.other-stream": {
    file: "src/backend/tests/features/remote-desktop/moonlight/stream-page.test.ts",
    test: "lets a page change only the stream it started",
  },
  "moonlight.fake-message": {
    file: "src/ui/tests/features/remote-desktop/moonlight-embed.test.ts",
    test: "ignores other frames, origins and messages",
  },
  "moonlight.frame-sandbox": {
    file: "src/ui/tests/features/remote-desktop/moonlight-ui.test.tsx",
    test: "frames the stream in a sandbox without the shell's origin",
  },
  "web-page.boxed": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "is boxed in on every answer, errors and redirects included",
  },
  "web-page.opened-directly": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "can't be opened as a page of its own",
  },
  "web-page.termix-cookies": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "never sends Termix's cookies or login on, or the site's cookies back",
  },
  "web-page.other-target": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "only ever asks its own server",
  },
  "web-page.redirect": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "follows a redirect on its own server and stops at any other",
  },
  "web-page.own-headers": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "leaves out what a browser would not let a page set",
  },
  "web-page.socket": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "are refused without a ticket, access or a plain path",
  },
  "web-page.other-storage": {
    file: "src/backend/tests/http/page-proxy/site.test.ts",
    test: "keeps the page's cookies and storage per ticket",
  },
  "web-page.request-target": {
    file: "src/backend/tests/features/web-endpoint/routes.test.ts",
    test: "takes the target from the saved page, never the request",
  },
  "web-page.other-ticket": {
    file: "src/backend/tests/features/web-endpoint/routes.test.ts",
    test: "keeps the login with the person's own ticket",
  },
  "web-page.access-taken": {
    file: "src/backend/tests/features/web-endpoint/routes.test.ts",
    test: "counts access taken away at once, for sockets too",
  },
  "web-page.server-itself": {
    file: "src/backend/tests/features/web-endpoint/routes.test.ts",
    test: "never reaches this server itself or cloud metadata",
  },
  "web-page.no-ssh": {
    file: "src/backend/tests/features/web-endpoint/routes.test.ts",
    test: "is refused until an admin allows it",
  },
  "web-page.certificate": {
    file: "src/backend/tests/features/web-endpoint/routes.test.ts",
    test: "asks once and remembers that certificate only",
  },
  "web-page.grant": {
    file: "src/backend/tests/features/web-endpoint/routes.test.ts",
    test: "grants its own web view the saved page and nothing else",
  },
  "web-page.fake-message": {
    file: "src/ui/tests/features/web-endpoint/frame-messages.test.ts",
    test: "ignores anything it doesn't know, and script addresses",
  },
  "web-page.frame-origin": {
    file: "src/ui/tests/features/web-endpoint/frame-messages.test.ts",
    test: "ignores another window, and a page that has an origin",
  },
  "recording.other-person": {
    file: "src/backend/tests/features/session-recording/routes.test.ts",
    test: "keeps another person's recording away on every route",
  },
  "recording.other-file": {
    file: "src/backend/tests/features/session-recording/routes.test.ts",
    test: "never reads a file outside the recording folders",
  },
  "recording.folder-link": {
    file: "src/backend/tests/features/session-recording/storage.test.ts",
    test: "follows links before it decides",
  },
  "recording.folder-own-data": {
    file: "src/backend/tests/features/session-recording/storage.test.ts",
    test: "refuses Termix's own data and program folders, and what holds them",
  },
  "recording.stored-path": {
    file: "src/backend/tests/features/session-recording/storage.test.ts",
    test: "never leaves the folders recordings are kept in",
  },
  "recording.planted-link": {
    file: "src/backend/tests/features/session-recording/writer.test.ts",
    test: "never writes into a file or link that is already there",
  },
  "recording.upload-flood": {
    file: "src/backend/tests/features/session-recording/upload.test.ts",
    test: "closes on more than any serial port could send",
  },
  "proxmox.bad-guest": {
    file: "src/backend/tests/features/proxmox/routes.test.ts",
    test: "refuses a guest or action it does not know",
  },
  "proxmox.bad-node-name": {
    file: "src/backend/tests/features/proxmox/console.test.ts",
    test: "refuses a node or id that could break the command",
  },
  "proxmox.ticket-in-command": {
    file: "src/backend/tests/features/proxmox/console.test.ts",
    test: "reads the VNC ticket from stdin, never the command line",
  },
  "host-source.other-user": {
    file: "src/backend/tests/hosts/routes/host-source-routes.test.ts",
    test: "is only there for its owner",
  },
  "settings.bad-server-theme": {
    file: "src/backend/tests/preferences/look.test.ts",
    test: "refuse bad ids, bad files and more than 20",
  },
  "supply.expired-cert": {
    file: "src/backend/tests/plugins/registry-index.test.ts",
    test: "refuses a release signed by an expired certificate",
  },
  "supply.revoked-key": {
    file: "src/backend/tests/plugins/registry-index.test.ts",
    test: "refuses a release signed by a revoked key",
  },
  "supply.wrong-tier-key": {
    file: "src/backend/tests/plugins/registry-index.test.ts",
    test: "refuses a community certified key for an official release",
  },
  "supply.swapped-file": {
    file: "src/backend/tests/plugins/registry-index.test.ts",
    test: "refuses a file that does not match its signature",
  },
  "supply.other-registry-key": {
    file: "src/backend/tests/plugins/registry-index.test.ts",
    test: "checks against the keys of the registry it came from",
  },
  "supply.downgrade": {
    file: "src/backend/tests/plugins/manage.test.ts",
    test: "never moves to an older version unless the admin names it",
  },
  "supply.wrong-attestation": {
    file: "src/backend/tests/plugins/provenance.test.ts",
    test: "refuses a bundle for another file or digest",
  },
  "supply.not-an-attestation": {
    file: "src/backend/tests/plugins/provenance.test.ts",
    test: "refuses something that is not an in-toto bundle",
  },
  "supply.revoked-root": {
    file: "src/backend/tests/plugins/trust-chain.test.ts",
    test: "refuses a cert for a revoked key or from a revoked root",
  },
  "vault.private-signer": {
    file: "src/backend/tests/features/vault/access.test.ts",
    test: "lets a personal profile from someone who cannot share reach no private host",
  },
  "vault.borrowed-profile": {
    file: "src/backend/tests/features/vault/access.test.ts",
    test: "never signs in with someone else's private profile",
  },
  "step-ca.private-ca": {
    file: "src/backend/tests/features/vault/step-ca.test.ts",
    test: "gives an untrusted profile only the admin's list",
  },
  "secret-sources.private-endpoint": {
    file: "src/backend/tests/features/secret-sources/hosts.test.ts",
    test: "never calls a private address the admin did not list",
  },
  "secret-sources.borrowed-source": {
    file: "src/backend/tests/features/secret-sources/access.test.ts",
    test: "keeps another user's source out of every route",
  },
  "secret-sources.source-token": {
    file: "src/backend/tests/features/secret-sources/providers.test.ts",
    test: "never hands out its own token",
  },
  "secret-sources.listed-secret": {
    file: "src/backend/tests/features/secret-sources/listing.test.ts",
    test: "opens vaults, then items, then fields",
  },
  "login.reset-code-guess": {
    file: "src/backend/tests/users/password-reset.test.ts",
    test: "burns a code after 5 tries, even from many addresses",
  },
  "login.reset-code-supply": {
    file: "src/backend/tests/users/password-reset.test.ts",
    test: "sends 10 codes a day at most, and does not say when it stops",
  },
  "login.reset-list-users": {
    file: "src/backend/tests/auth/GHSA-vwmj-3m3c-h2r2.test.ts",
    test: "gives the same reset answer for known, unknown and SSO users",
  },
  "login.time-list-users": {
    file: "src/backend/tests/auth/login-pipeline.test.ts",
    test: "answers in the same time for a known and an unknown name",
  },
  "login.hash-flood": {
    file: "src/backend/tests/auth/passwords.test.ts",
    test: "queues some, refuses the rest and recovers",
  },
  "login.history-flood": {
    file: "src/backend/tests/database/repositories/login-history-repository.test.ts",
    test: "keeps the good sign ins when somebody floods it with wrong tries",
  },
  "login.history-other-user": {
    file: "src/backend/tests/users/routes/login-history-routes.test.ts",
    test: "keeps other people's sign ins for session admins",
  },
  "login.path-spelling": {
    file: "src/backend/tests/http/GHSA-mcf3-qh6h-rcm7.test.ts",
    test: "counts a path with a slash at the end as the same path",
  },
  "login.slow-code-guessing": {
    file: "src/backend/tests/auth/GHSA-3w97-qgmf-p578.test.ts",
    test: "adds wrong codes up when they come slowly",
  },
  "login.unfinished-flood": {
    file: "src/backend/tests/features/sso/GHSA-5395-w79f-cv2r.test.ts",
    test: "never keeps more waiting logins than the limit",
  },
  "share.editor-jump-host": {
    file: "src/backend/tests/hosts/routes/GHSA-j382-8657-94gq.test.ts",
    test: "refuses a jump host the editor can't reach",
  },
  "share.editor-tunnel": {
    file: "src/backend/tests/features/tunnels/GHSA-h6j3-q4r7-xqh4.test.ts",
    test: "refuses an editor's new autostart through another host",
  },
  "share.client-route": {
    file: "src/backend/tests/features/file-manager/GHSA-q378-6h76-7mrv.test.ts",
    test: "ignores a route the client sent (%o)",
  },
  "share.foreign-host-id": {
    file: "src/backend/tests/features/ssh-terminal/GHSA-99c3-w4xg-q9hj.test.ts",
    test: "connects like Quick Connect and touches nothing of that host",
  },
  "import.access-rows": {
    file: "src/backend/tests/plugins/GHSA-x4xw-792f-7xrr.test.ts",
    test: "never takes access rows from a file",
  },
  "import.endless-view": {
    file: "src/backend/tests/database/GHSA-6vfq-4qxx-3r8v.test.ts",
    test: "the import route opens its upload this way",
  },
  "import.slow-file": {
    file: "src/backend/tests/features/import-export/GHSA-w62p-37m4-rhfm.test.ts",
    test: "stops one that takes too long and keeps the server free",
  },
  "host.endless-line": {
    file: "src/backend/tests/hosts/GHSA-3vg8-phq7-m98x.test.ts",
    test: "cuts long lines but keeps JSON whole",
  },
  "host.windows-names": {
    file: "src/backend/tests/features/file-manager/GHSA-qmf2-78hx-4vrq.test.ts",
    test: "sends %s without the shell seeing it",
  },
  "alerts.slow-pattern": {
    file: "src/backend/tests/features/alerts/GHSA-gcwv-jw9p-x9m7.test.ts",
    test: "answers at once",
  },
  "plugin.held-retry": {
    file: "src/backend/tests/plugins/routes/GHSA-qhpq-mfmv-q79c.test.ts",
    test: "does not start a plugin that is off through retry",
  },
  "plugin.service-object": {
    file: "src/backend/tests/plugins/GHSA-rvwf-cgm6-x4vf.test.ts",
    test: "does not offer %s",
  },
  "scan.hidden-target": {
    file: "src/backend/tests/hosts/scan/targets.test.ts",
    test: "refuses ranges that hide a blocked address",
  },
  "scan.metadata-inside-range": {
    file: "src/backend/tests/hosts/scan/targets.test.ts",
    test: "leaves a metadata address out of an allowed range",
  },
  "scan.no-permission": {
    file: "src/backend/tests/hosts/routes/host-scan-routes.test.ts",
    test: "answers 403 without network.scan",
  },
  "scan.flood": {
    file: "src/backend/tests/hosts/routes/host-scan-routes.test.ts",
    test: "limits how often one user scans",
  },
  "desktop.process-attacks": {
    file: "src/backend/tests/plugins/sandbox/desktop-fence.test.ts",
    test: "refuses the hostile suite's process attacks",
  },
};

export const ALL = {
  ...BACKEND,
  ...RUNNER,
  ...FRAME,
  ...LEAKS,
  ...PAGE,
  ...SUPPLY,
};
