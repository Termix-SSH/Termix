# Everything a plugin can call

Made from the code by `scripts/stable-api.cjs`. Don't edit it by hand. How to use the calls is in
`PLUGIN-GUIDE.md`, full signatures of the `/ui` exports are in the SDK types, and the rules for removing
something are under "What stays stable" there.

## Backend: ctx

### ctx.asUser

- `ctx.asUser`: `<T>(userId: string, fn: () => T | Promise<T>) => Promise<T>`. Runs `fn` with `userId` as the acting user.

### ctx.audit

- `ctx.audit.chain.checkHead`: `(head: PluginAuditChainHead) => Promise<PluginAuditSavedHeadResult>`. Compares a head saved earlier with what the server holds now.
- `ctx.audit.chain.status`: `() => Promise<PluginAuditChainResult>`. The last hourly check, or null before the first one ran.
- `ctx.audit.chain.verify`: `() => Promise<PluginAuditChainResult>`. Checks the whole chain now.
- `ctx.audit.exportBatches`: `(filters?: PluginAuditFilters, batchSize?: number) => AsyncGenerator<PluginAuditEntry[], any, any>`. Stored lines in time order, in batches, so an export never holds the whole trail in memory.
- `ctx.audit.list`: `(options?: { filters?: PluginAuditFilters; limit?: number; offset?: number; }) => Promise<{ entries: PluginAuditEntry[]; total: number; }>`. A page of stored lines, newest first.
- `ctx.audit.record`: `(entry: { action: string; resourceType?: string; resourceId?: string; resourceName?: string; details?: string; success: boolean; errorMessage?: string; request?: unknown; }) => Promise<void>`
- `ctx.audit.subscribe`: `(handler: (entry: PluginAuditEntry) => void) => () => void`. Called for every audit line core or any plugin writes, after it is accepted.

### ctx.auth

- `ctx.auth.completeRedirectLogin`: `(methodId: string, req: unknown, res: unknown) => Promise<void>`. Finishes a redirect login from one of this plugin's own public routes: runs the registered method's `callback`, then core finds or provisions the user, runs second factors and redirects the browser back with a session, exactly like `/users/auth/<methodId>/callback`.
- `ctx.auth.countLinkedUsers`: `(provider: string) => Promise<number>`. How many users are linked to an external identity from `provider` (the `provider` of the identities this plugin returns).
- `ctx.auth.identities.link`: `(userId: string, identity: PluginLinkedIdentity) => Promise<void>`. Ties an identity to the user.
- `ctx.auth.identities.list`: `(userId: string) => Promise<PluginLinkedIdentity[]>`
- `ctx.auth.identities.unlink`: `(userId: string, provider: string) => Promise<void>`. Removes the user's identities from a provider.
- `ctx.auth.issueUserToken`: `(userId: string, options: PluginUserTokenOptions) => Promise<PluginUserToken>`. A short-lived session for an existing user, for calling core's own HTTP API as them from work with no request behind it, like a scheduled task calling the API.
- `ctx.auth.listSecondFactors`: `() => Promise<{ id: string; pluginId: string; }[]>`. Second factors from every running plugin.
- `ctx.auth.loginRateLimit.isLocked`: `(ip: string, key: string) => Promise<{ locked: boolean; remainingTime?: number; }>`
- `ctx.auth.loginRateLimit.recordFailure`: `(ip: string, key: string) => Promise<void>`
- `ctx.auth.policy.provide`: `(provider: PluginAuthPolicyProvider) => () => void`. Needs auth:policy.
- `ctx.auth.recordEnrollment`: `(userId: string, factorId: string) => Promise<void>`. Marks a user as enrolled in one of this plugin's factors.
- `ctx.auth.registerKeyboardInteractiveHandler`: `(handler: PluginKeyboardInteractiveHandler) => void`. A host-independent keyboard-interactive handler.
- `ctx.auth.registerLoginMethod`: `(method: PluginLoginMethod) => void`
- `ctx.auth.registerSecondFactor`: `(factor: PluginSecondFactor) => void`
- `ctx.auth.registerSshAuthProvider`: `(provider: PluginSshAuthProvider) => void`
- `ctx.auth.registerWebAuthnCeremony`: `?(ceremony: PluginWebAuthnCeremony) => void`. A WebAuthn step this plugin's frames can ask the shell to run with `app.auth.webauthn(id, extra)`.
- `ctx.auth.removeEnrollment`: `(userId: string, factorId: string) => Promise<void>`
- `ctx.auth.revokeSessions`: `(match: { providerId?: number; sub?: string; sid?: string; }) => Promise<number>`. Revokes sessions whose login carried matching `logoutClaims`, for a back-channel logout.

### ctx.capabilities

- `ctx.capabilities.has`: `(capability: string) => Promise<boolean>`. Whether this plugin currently holds `capability`.
- `ctx.capabilities.require`: `(capability: string) => Promise<void>`. Throws PluginCapabilityError if this plugin does not hold `capability`.

### ctx.credentials

- `ctx.credentials.createSshKey`: `(input: PluginSshKeyCredentialInput) => Promise<{ id: number; }>`. Saves a key pair as a new encrypted credential owned by the acting user and returns its id.
- `ctx.credentials.list`: `() => Promise<PluginCredentialSummary[]>`. The acting user's own credentials by name, with no secret material, so a plugin can point a host at one.
- `ctx.credentials.listSshKeys`: `() => Promise<PluginSshKeyCredential[]>`. The acting user's own SSH key credentials, without any private material.
- `ctx.credentials.publicKey`: `(credentialId: number) => Promise<string>`. The public key line of an SSH key credential the acting user can see (their own, with the core credentials.view permission).
- `ctx.credentials.registerSecretResolver`: `(scheme: string, resolve: (userId: string, reference: string) => Promise<string>, options?: { unlockTab?: string; }) => void`. Registers this plugin as the resolver for "<scheme>://..." references in a host's secret fields (secret-sources registers "op" for "op://vault/item/field").
- `ctx.credentials.resolveHostProtocol`: `(hostId: number, protocol: string) => Promise<PluginProtocolTarget>`. The host's login for one of this plugin's own contributes.protocols.
- `ctx.credentials.resolveKeyRefs`: `(key: string, passphrase?: string) => Promise<{ key: string; passphrase?: string; }>`. Replaces secret references ("op://...") in a key and its passphrase with the real values, for the acting user.
- `ctx.credentials.resolveLogin`: `(credentialId: number) => Promise<{ username: string; password: string; }>`. A saved credential's username and password, for a login the plugin makes itself (a Quick Connect session with no saved host).
- `ctx.credentials.setSshKeyCertificate`: `(credentialId: number, certificate: string) => Promise<{ id: number; changed: boolean; }>`. Stores a CA-signed OpenSSH certificate next to an existing SSH key credential, so core offers key plus certificate when it connects through that credential.

### ctx.currentActor

- `ctx.currentActor`: `() => string`. The acting user for the current call, when there is one.

### ctx.db

- `ctx.db.batch`: `(queries: { toSQL(): { sql: string; params: unknown[]; }; }[]) => Promise<void>`. Runs write queries in one transaction: all of them or none.
- `ctx.db.client`: `<T = unknown>() => Promise<T>`. Drizzle handle, scoped to this plugin's tables.
- `ctx.db.define`: `<T = unknown>(definition: PluginTableDefinition) => Promise<T>`. Registers a definition and returns its queryable table object.
- `ctx.db.dialect`: `"sqlite" | "postgres" | "mysql"`. The engine the server runs on.
- `ctx.db.persist`: `(options?: { lazy?: boolean; }) => Promise<void>`. Flushes writes to disk.
- `ctx.db.refs`: `<T = unknown>() => Promise<T>`. Core tables a plugin may join against: users, hosts, roles, userRoles.

### ctx.desktop

- `ctx.desktop.available`: `() => Promise<boolean>`. Whether the server runs embedded in the desktop app, so the calls above can work.
- `ctx.desktop.grantView`: `?(request: PluginViewGrantRequest) => Promise<{ grant: string; expiresAt: number; }>`. Lets this plugin's frames show one page in a view the shell draws: a native view in the desktop app, a credentialless sandboxed iframe in a browser.
- `ctx.desktop.launchExternalClient`: `(request: PluginExternalClientRequest) => Promise<{ success: boolean; error?: string; }>`. Opens the operating system's own client for a protocol.
- `ctx.desktop.local.available`: `() => Promise<boolean>`. Whether local access is possible: embedded backend and capability granted.
- `ctx.desktop.local.fs`: `{ list: (dirPath: string) => Promise<{ path: string; parent: string; entries: PluginLocalDirEntry[]; }>; mkdir: (parentPath: string, name: string) => Promise<string>; createFile: (parentPath: string, name: string) => Promise<string>; rename: (path: string, newName: string) => Promise<string>; ensureDir: (dirPath: string, rootPath?: string) => Promise<string>; exists: (paths: string[]) => Promise<string[]>; walk: (rootPaths: string[]) => Promise<PluginLocalWalkResult>; trash: (paths: string[]) => Promise<{ trashed: number; failed: { path: string; error: string; }[]; }>; reveal: (path: string) => Promise<void>; open: (path: string) => Promise<void>; openInEditor: (path: string) => Promise<void>; openRead: (path: string) => Promise<{ stream: ReadableStream; size: number; }>; openDownload: (options: { rootPath: string; destPath: string; transferId: string; overwrite?: boolean; }) => Promise<PluginLocalDownload>; }`
- `ctx.desktop.local.info`: `() => Promise<{ home: string; separator: string; platform: Platform; userDataDir: string; backendPort: number; link: { serverUrl: string; token: string; headers: Record<string, string>; allowInvalidCertificate: boolean; }; }>`
- `ctx.desktop.local.linkJson`: `(pathname: string) => Promise<unknown>`. GET a JSON route on the linked server with the link's session, proxy headers and certificate rules.
- `ctx.desktop.local.pluginFetch`: `(origin: "local" | "remote", subPath: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Buffer<ArrayBufferLike> | ReadableStream; signal?: AbortSignal; }) => Promise<PluginLocalResponse>`. Calls this plugin's own HTTP routes on the embedded backend ("local") or on the server the desktop is linked to ("remote"), as the acting user.
- `ctx.desktop.local.pty`: `{ spawn: (options?: { cols?: number; rows?: number; shell?: string; }) => Promise<PluginLocalPty>; }`
- `ctx.desktop.openIsolatedWindow`: `(request: PluginOpenIsolatedWindowRequest) => Promise<{ success: true; }>`

### ctx.diagnostics

- `ctx.diagnostics.provide`: `(section: PluginDiagnosticsSection) => () => void`. One section per plugin; a second call replaces the first.

### ctx.disposables

- `ctx.disposables.add`: `(dispose: () => void | Promise<void>) => void`

### ctx.events

- `ctx.events.emit`: `(topic: string, payload: unknown) => void`. Topics are namespaced to plugin.<id>.* unless the plugin holds events:core.
- `ctx.events.on`: `(topic: string, listener: (payload: unknown) => void) => () => void`. The topic must be listed in the manifest's sandbox.events.

### ctx.fetch

- `ctx.fetch`: `(url: string, init?: PluginFetchInit) => Promise<Response>`. Outbound HTTP through core's SSRF guard.

### ctx.files

- `ctx.files.dataDir`: `() => Promise<string>`. The plugin's own folder under DATA_DIR, created if it does not exist yet.
- `ctx.files.readEnvFile`: `(name: string) => Promise<{ text: string; modifiedMs: number; }>`. Reads the file an admin named in one of the manifest's env variables marked `"file": true` (a config file mounted into the container).
- `ctx.files.readSecret`: `(ref: { env: string; } | { file: string; }) => Promise<string>`. A secret a config file points at: an environment variable of the server or a file such as a Docker secret.

### ctx.hosts

- `ctx.hosts.activity.provide`: `(provider: PluginActivityProvider) => () => void`. Becomes the store behind the dashboard's recent activity and ctx.hosts.recordActivity.
- `ctx.hosts.checkAccess`: `(hostId: number, level: PluginHostShareLevel) => Promise<PluginHostAccess>`. The same access rule ctx.ssh.connect enforces, but naming the level, not just yes/no.
- `ctx.hosts.connectPolicy.disconnect`: `?(hostId: number, options?: { reason?: string; }) => Promise<number>`. Ends every connection core holds open to the host, for every user and plugin: terminals, file transfers, tunnels and pooled background connections.
- `ctx.hosts.connectPolicy.provide`: `(provider: PluginConnectPolicyProvider) => () => void`. Registers this plugin's policy.
- `ctx.hosts.create`: `(host: PluginHostCreateInput) => Promise<PluginHostRecord>`. Creates a host owned by the acting user, encrypted the same way the host editor's own create route does it.
- `ctx.hosts.delete`: `(hostId: number) => Promise<boolean>`. Deletes a host the acting user owns, the same way the host editor's delete does: its access grants, activity and plugin settings go with it and remote sync gets a tombstone.
- `ctx.hosts.exportMany`: `(options?: { share?: boolean; hostIds?: number[]; }) => Promise<PluginHostExport>`. The acting user's own hosts as Termix JSON.
- `ctx.hosts.folders.ensure`: `(name: string, style?: { color?: string; icon?: string; }) => Promise<void>`. Creates the folder row if missing and sets its color and icon.
- `ctx.hosts.folders.removeEmpty`: `(name: string) => Promise<boolean>`. Removes the folder row and subfolders once no host is left in them.
- `ctx.hosts.get`: `(hostId: number) => Promise<PluginHostSummary>`. One host the acting user can see, or null if it does not exist or they cannot.
- `ctx.hosts.importMany`: `(hosts: Record<string, unknown>[], options?: PluginHostImportOptions) => Promise<PluginHostImportResult>`. Imports Termix JSON host rows for the acting user, the same way POST /host/bulk-import does: up to 100 rows, jump hosts remapped by exportId, defaults, protocol logins and plugin settings applied, one save at the end.
- `ctx.hosts.importSshConfig`: `(content: string, options?: Pick<PluginHostImportOptions, "overwrite" | "atomic">) => Promise<PluginHostImportResult>`. Imports the Host entries of an OpenSSH config file.
- `ctx.hosts.list`: `() => Promise<PluginHostSummary[]>`. Every host the acting user owns or was shared, without secrets.
- `ctx.hosts.listOwned`: `() => Promise<PluginHostRecord[]>`. Every host the acting user owns, decrypted and wide (PluginHostRecord, not the narrow list() summary).
- `ctx.hosts.listRoles`: `() => Promise<PluginShareableRole[]>`. Non-system roles the caller may pick as a share target.
- `ctx.hosts.listUsers`: `() => Promise<PluginShareableUser[]>`. Users the caller may pick as a share target, for building a picker UI.
- `ctx.hosts.locks.provide`: `(provider: PluginHostLockProvider) => () => void`. Registers this plugin's locks.
- `ctx.hosts.probeTargets`: `(filter?: { hostIds?: number[]; }) => Promise<PluginHostProbeTarget[]>`. The hosts the acting user may connect to (their own and shared ones) as a status provider needs them: address, port and jump hosts, no secrets.
- `ctx.hosts.recordActivity`: `(hostId: number, type: string, hostName: string) => Promise<void>`. Adds a recent activity entry for the acting user, rate limited and refused for a host they cannot reach, like the dashboard's own route.
- `ctx.hosts.registerImportNormalizer`: `(normalizer: PluginHostImportNormalizer) => () => void`. Validates and writes this plugin's own host settings from an imported row.
- `ctx.hosts.sessionActive`: `(hostId: number) => Promise<boolean>`. Whether a session is open to the host right now.
- `ctx.hosts.setShares`: `(hostId: number, grants: PluginHostShareGrant[]) => Promise<PluginHostShareResult>`. Replaces every grant on a host the acting user owns with this list.
- `ctx.hosts.share`: `(hostId: number, targets: PluginShareTarget[], permissionLevel: PluginHostShareLevel, durationHours?: number) => Promise<PluginHostShareResult>`. Grants access to a host the caller manages, snapshotting shared secrets for each target the same way the host editor's own share action does.
- `ctx.hosts.status.check`: `(hostId: number) => Promise<PluginHostStatusEntry>`. Checks the host now unless core checked it recently.
- `ctx.hosts.status.get`: `(hostId: number) => Promise<PluginHostStatusEntry>`. The last known status, or null when core has not checked the host yet or the acting user cannot reach it.
- `ctx.hosts.status.provide`: `(provider: PluginHostStatusProvider) => () => void`. Becomes core's host status.
- `ctx.hosts.status.registerPort`: `(connectionType: string, resolve: (hostId: number) => number | Promise<number>) => () => void`. Tells core which port proves a host of this connection type is up, for protocols whose port lives in the plugin's own host settings.
- `ctx.hosts.status.reportLogin`: `(hostId: number, outcome: { ok: boolean; hostKeyChanged?: boolean; }) => void`. Reports a login attempt.
- `ctx.hosts.trackSession`: `(hostId: number) => () => void`. Marks a live session on a host, for the online indicator.
- `ctx.hosts.update`: `(hostId: number, patch: Partial<PluginHostCreateInput>) => Promise<PluginHostRecord>`. Updates a host the acting user owns.

### ctx.http

- `ctx.http.baseUrl`: `(req: unknown) => string`. The public base URL a request came in on: origin plus the install's base path, no trailing slash.
- `ctx.http.router`: `<T = unknown>(options?: PluginRouterOptions) => T`. Returns an Express Router mounted at /plugin-api/<id>/.

### ctx.jobs

- `ctx.jobs.fail`: `(id: string) => Promise<void>`
- `ctx.jobs.finish`: `(id: string) => Promise<void>`
- `ctx.jobs.start`: `(title: string, onStop?: () => void | Promise<void>) => Promise<string>`
- `ctx.jobs.update`: `(id: string, percent: number) => Promise<void>`

### ctx.kv

- `ctx.kv.delete`: `(key: string) => Promise<boolean>`
- `ctx.kv.get`: `(key: string) => Promise<unknown>`. The stored value, or null when the key was never set.
- `ctx.kv.list`: `() => Promise<string[]>`
- `ctx.kv.set`: `(key: string, value: unknown) => Promise<void>`

### ctx.log

- `ctx.log.debug`: `(message: string) => void`
- `ctx.log.error`: `(message: string, error?: Error) => void`
- `ctx.log.info`: `(message: string) => void`
- `ctx.log.warn`: `(message: string) => void`

### ctx.manifest

- `ctx.manifest.author.name`: `string`
- `ctx.manifest.author.url`: `?string`
- `ctx.manifest.backend`: `?string`. Built backend entry, relative to the plugin root.
- `ctx.manifest.capabilities`: `string[]`. Catalog capability ids.
- `ctx.manifest.category`: `string`
- `ctx.manifest.contributes.actionSlots`: `?PluginActionSlot[]`
- `ctx.manifest.contributes.actions`: `?PluginActionContribution[]`
- `ctx.manifest.contributes.auth`: `?PluginAuthContribution`
- `ctx.manifest.contributes.dashboardCards`: `?PluginViewContribution[]`
- `ctx.manifest.contributes.guest`: `?boolean`. The frontend also runs on anonymous guest pages (shared-session and collab links), where it is activated with app.guest set.
- `ctx.manifest.contributes.guestViews`: `?string[]`. `?view=` names an anonymous guest page may open.
- `ctx.manifest.contributes.hostCapability`: `?HostCapabilityContribution | HostCapabilityContribution[]`. A host-editor checkbox backed by a boolean column on the host record.
- `ctx.manifest.contributes.hostSections`: `?PluginViewContribution[]`. Cards on the host page, filled with app.registerHostSection.
- `ctx.manifest.contributes.http`: `?PluginHttpContribution`
- `ctx.manifest.contributes.keybindingActions`: `?PluginKeybindingActionContribution[]`. Keybinding actions this plugin adds to Appearance > Keybindings, with the parameters a saved binding carries.
- `ctx.manifest.contributes.layouts`: `?PluginLayoutContribution[]`. Whole-app layouts.
- `ctx.manifest.contributes.mobile`: `?PluginMobileContribution`. How the plugin shows in the Termix mobile app.
- `ctx.manifest.contributes.operations`: `?PluginOperationsContribution`. What this plugin can do, for every surface to find on its own.
- `ctx.manifest.contributes.panels`: `?PluginViewContribution[]`
- `ctx.manifest.contributes.permissions`: `?PluginPermissionContribution[]`
- `ctx.manifest.contributes.protocols`: `?PluginProtocolContribution[]`. Connection protocols whose per-host login core stores, encrypts, shares, exports and syncs for this plugin, read back with ctx.credentials.resolveHostProtocol.
- `ctx.manifest.contributes.settings`: `?PluginSettingsContribution`
- `ctx.manifest.contributes.syncEntities`: `?string[]`. Wire names of the sync entities this plugin registers with ctx.sync.registerEntity, so a server can name them while the plugin is off and a desktop can list them in its sync settings.
- `ctx.manifest.contributes.tabs`: `?PluginTabContribution[]`
- `ctx.manifest.contributes.themes`: `?PluginThemeContribution[]`. Themes.
- `ctx.manifest.contributes.uiPresets`: `?Record<"simple" | "balanced" | "advanced", Record<string, unknown>>`. This plugin's Appearance defaults for each interface preset, read in the frontend with usePluginUiPreferences.
- `ctx.manifest.contributes.uses`: `?string[]`. Other plugins' action, slot and extension point ids this plugin calls, fills or extends.
- `ctx.manifest.dependencies`: `?Record<string, string>`. pluginId -> semver range.
- `ctx.manifest.description`: `string`
- `ctx.manifest.desktop`: `?PluginDesktopMode`. How a linked desktop treats this plugin.
- `ctx.manifest.docs`: `?string`. Where the plugin's docs live.
- `ctx.manifest.engine.api`: `string`. Semver range of the plugin API it needs, e.g.
- `ctx.manifest.engine.termix`: `string`. Semver range of Termix releases the plugin runs on, e.g.
- `ctx.manifest.env`: `?PluginEnvVar[]`. Environment variables the plugin reads.
- `ctx.manifest.features`: `?string[]`. Short lines listing what the plugin does, shown on its page.
- `ctx.manifest.frontend`: `?string`. Built frontend entry, relative to the plugin root.
- `ctx.manifest.icon`: `?string`
- `ctx.manifest.id`: `string`
- `ctx.manifest.license`: `string`
- `ctx.manifest.locales`: `?string`. Locales directory, relative to the plugin root.
- `ctx.manifest.name`: `string`
- `ctx.manifest.nativeDependencies`: `?string[]`. Bare npm package names carrying a native (.node) binding.
- `ctx.manifest.optionalDependencies`: `?Record<string, string>`. pluginId -> semver range.
- `ctx.manifest.platforms`: `?string[]`
- `ctx.manifest.provides`: `?PluginServiceProvide[]`
- `ctx.manifest.providesSecret`: `?PluginSecretProvide[]`
- `ctx.manifest.repository`: `?string`
- `ctx.manifest.requires`: `?PluginServiceRequire[]`
- `ctx.manifest.requiresSecret`: `?PluginSecretRequire[]`
- `ctx.manifest.runtime`: `?"desktop"`. "desktop": the plugin only loads on a desktop app's own embedded backend, never on a server.
- `ctx.manifest.sandbox.alwaysOn`: `?boolean`. Never stop the process when idle.
- `ctx.manifest.sandbox.events`: `?string[]`. Event topics this plugin listens to with ctx.events.on.
- `ctx.manifest.sandbox.memoryMb`: `?number`. Heap limit in MiB.
- `ctx.manifest.sandbox.registry`: `?string[]`. Registry keys this plugin fills with ctx.registry.provide.
- `ctx.manifest.sandbox.schedules`: `?PluginSandboxSchedule[]`. Repeating jobs.
- `ctx.manifest.sandbox.workers`: `?boolean`. The backend starts worker threads (plugin API 2.3).
- `ctx.manifest.version`: `string`
- `ctx.manifest.video`: `?string`. A YouTube link shown at the top of the plugin's page.

### ctx.network

- `ctx.network.lookup`: `(host: string, options?: { family?: 4 | 6; }) => Promise<string>`. Looks up a host name on the Termix server and returns the first address, or null when it has none.
- `ctx.network.tcpProbe`: `(host: string, port: number, options?: { timeoutMs?: number; }) => Promise<boolean>`. Whether a TCP port answers.

### ctx.notify

- `ctx.notify.channels`: `() => Promise<PluginNotificationChannel[]>`. The acting user's channels, without their config.
- `ctx.notify.send`: `(notification: PluginNotification) => Promise<PluginNotifyResult>`. Sends an alert.
- `ctx.notify.serve`: `(hub: PluginNotifyHub) => () => void`. Makes this plugin the hub.

### ctx.operations

- `ctx.operations.approvals.decide`: `(input: { approvalId: string; approve: boolean; comment?: string; }) => Promise<PluginOperationOutcome>`. Approves or rejects a waiting action.
- `ctx.operations.approvals.provide`: `(provider: (input: PluginOperationApprovalInput) => PluginOperationApprovalDecision | Promise<PluginOperationApprovalDecision>) => () => void`
- `ctx.operations.emit`: `(eventId: string, payload?: unknown, options?: { hostId?: number; }) => Promise<void>`
- `ctx.operations.invoke`: `(actionId: string, options?: PluginOperationInvokeOptions) => Promise<PluginOperationOutcome>`
- `ctx.operations.list`: `(options?: { lang?: string; surface?: keyof OperationSurfaces; }) => Promise<unknown>`
- `ctx.operations.onEvent`: `(subscription: { pattern: string; handler: (event: PluginOperationEvent) => void | Promise<void>; userId?: string; cooldownMs?: number; }) => () => void`
- `ctx.operations.register`: `(id: string, handler: PluginOperationHandler) => void`
- `ctx.operations.run`: `(actionId: string, options?: PluginOperationInvokeOptions) => Promise<PluginOperationOutcome>`. Runs one of this plugin's own actions from its route, so a button press goes through the same checks and lands in the same history.
- `ctx.operations.runs.cancel`: `(input: { runId: string; }) => Promise<{ cancelled: boolean; }>`. Stops a running action, or withdraws one waiting for approval.
- `ctx.operations.runs.undo`: `(input: { runId: string; confirmed?: boolean; }) => Promise<PluginOperationOutcome>`. Runs the action's undo with the input the run recorded.

### ctx.pluginId

- `ctx.pluginId`: `string`

### ctx.plugins

- `ctx.plugins.list`: `() => Promise<PluginSummary[]>`

### ctx.process

- `ctx.process.ensureBinary`: `(spec: PluginBinarySpec) => Promise<string>`. Returns the path of a verified executable: a matching prebuilt copy, the copy downloaded earlier, or a fresh download (which also needs network:outbound).
- `ctx.process.run`: `(file: string, args: readonly string[], options?: PluginProcessOptions) => Promise<PluginProcessHandle>`. Starts `file` with `args`, no shell.

### ctx.rbac

- `ctx.rbac.has`: `(permission: string) => Promise<boolean>`. Whether the user this call is running as holds `permission`.
- `ctx.rbac.hasFor`: `(userId: string, permission: string) => Promise<boolean>`. Whether `userId` holds `permission`.
- `ctx.rbac.require`: `(permission: string) => PluginMiddleware`. Middleware that rejects a request whose user lacks `permission`.

### ctx.registry

- `ctx.registry.consume`: `<T>(key: string) => Promise<T>`. The value another plugin provided.
- `ctx.registry.provide`: `<T>(key: string, value: T) => void`. The key must be listed in the manifest's sandbox.registry.
- `ctx.registry.revoke`: `(key: string, value?: unknown) => Promise<boolean>`

### ctx.schedule

- `ctx.schedule.after`: `(delayMs: number, fn: () => void | Promise<void>) => () => void`. Runs `fn` once after `delayMs`.
- `ctx.schedule.every`: `(intervalMs: number, fn: () => void | Promise<void>, options?: { id?: string; jitterMs?: number; runNow?: boolean; }) => () => void`. Runs `fn` every `intervalMs`.
- `ctx.schedule.keepAwake`: `?(reason: string, awake: boolean) => void`. Plugin API 2.9: keeps this plugin's process running while any reason is set.

### ctx.secrets

- `ctx.secrets.delete`: `(key: string) => Promise<void>`. Removes the acting user's secret.
- `ctx.secrets.get`: `(key: string) => Promise<string>`. The acting user's own copy of a secret this plugin stored, decrypted, or null when nothing is stored.
- `ctx.secrets.getShared`: `(pluginId: string, key: string, options?: { userId?: string; }) => Promise<string>`
- `ctx.secrets.offer`: `(key: string, resolve: (userId: string) => string | Promise<string>) => void`
- `ctx.secrets.seal`: `(value: string) => Promise<string>`. Encrypts a value with the installation key, for a plugin that keeps a secret in its own table and has to read it without an acting user (a second factor checked during login).
- `ctx.secrets.set`: `(key: string, value: string) => Promise<void>`. Stores a secret for the acting user, encrypted at rest.
- `ctx.secrets.unseal`: `(sealed: string) => Promise<string>`. Reverses seal().
- `ctx.secrets.withdraw`: `(key: string) => Promise<boolean>`

### ctx.services

- `ctx.services.get`: `<T extends object>(service: string, options?: { userId?: string; provider?: string; }) => Promise<T>`. The service must be listed in the manifest's `requires` (or be one this plugin provides).
- `ctx.services.provide`: `<T extends object>(service: string, implementation: T, options?: { name?: string; }) => void`. `name` registers one of several providers of the same service, for a service keyed by something the caller picks (sessions.live by session type).
- `ctx.services.providers`: `(service: string) => Promise<string[]>`. Names of the providers running now ("" for an unnamed one).

### ctx.settings

- `ctx.settings.get`: `<T = unknown>(key: string) => Promise<T>`. Install-wide admin settings.
- `ctx.settings.getAll`: `(scope: "admin" | "user" | "host", scopeId?: string | number) => Promise<Record<string, unknown>>`. Every value in one scope, with declared defaults merged in.
- `ctx.settings.getHost`: `<T = unknown>(hostId: string | number, key: string) => Promise<T>`. Per-host settings.
- `ctx.settings.getHostDefault`: `<T = unknown>(userId: string, key: string) => Promise<T>`. What a user's hosts get for a host field when nothing more specific sets it: their own defaults, then the server's, then the manifest default.
- `ctx.settings.getHostFor`: `<T = unknown>(hostId: string | number, userId: string, key: string) => Promise<T>`. The value as one user sees it.
- `ctx.settings.getUser`: `<T = unknown>(userId: string, key: string) => Promise<T>`. Per-user settings.
- `ctx.settings.listHostValues`: `<T = unknown>(key: string) => Promise<{ hostId: number; userId: string; value: T; }[]>`. Every host that saved a value for one of this plugin's host fields, across all users, with the host's owner.
- `ctx.settings.onChange`: `(key: string, listener: (value: unknown) => void) => () => void`. Fires when a key in this plugin's settings changes, from either the ctx API or the HTTP routes.
- `ctx.settings.onValidate`: `(scope: "admin" | "user" | "host", validator: (values: Record<string, unknown>, context: { hostId?: number; defaults?: { level: "admin" | "user" | "folder"; }; }) => void | Record<string, string> | Promise<void | Record<string, string>>) => () => void`. Checks a save from the settings screen or host editor before anything is written.
- `ctx.settings.readCore`: `(key: string) => Promise<string>`. Reads a core server setting from a small documented allowlist.
- `ctx.settings.set`: `(key: string, value: unknown) => Promise<void>`
- `ctx.settings.setHost`: `(hostId: string | number, key: string, value: unknown, options?: { inherit?: boolean; }) => Promise<void>`. Writes a host value, which makes it the host's own rather than following its defaults.
- `ctx.settings.setUser`: `(userId: string, key: string, value: unknown) => Promise<void>`

### ctx.ssh

- `ctx.ssh.autoResponses`: `(prompts: PluginKeyboardInteractivePrompt[], password: string) => string[]`. Stored password for password prompts, empty for the rest.
- `ctx.ssh.cancelInteraction`: `(interaction: string, request: { hostId?: number; requestId?: string; }) => Promise<void>`. Cancels a pending browser step on every provider that owns it.
- `ctx.ssh.classifyKeyboardInteractive`: `(round: { name: string; instructions: string; prompts: PluginKeyboardInteractivePrompt[]; }, host: PluginSshHost) => Promise<PluginKeyboardInteractiveDecision>`. What a keyboard-interactive round is.
- `ctx.ssh.connect`: `<Client = unknown>(host: number | PluginSshHost, options?: PluginSshConnectOptions) => Promise<PluginSshConnection<Client>>`
- `ctx.ssh.dropPooled`: `(pool: string, hostId: number) => void`. Closes this plugin's pooled connections to a host, for when its details changed.
- `ctx.ssh.exec`: `(host: number | PluginSshHost, command: string, options?: PluginSshExecOptions) => Promise<PluginSshExecResult>`. Runs one command on a host with its stored login and closes the connection.
- `ctx.ssh.jumpChain`: `<Client = unknown>(jumpHosts: { hostId: number; }[], options?: { forHost?: PluginSshHost; prompt?: PluginSshPromptChannel; }) => Promise<PluginSshConnection<Client>>`. A ready client at the end of a jump host chain, each hop resolved and authenticated through the pipeline.
- `ctx.ssh.openTransport`: `(host: PluginSshHost, config: Record<string, unknown>, options?: { resolveDns?: boolean; log?: (level: "info" | "warning" | "error", message: string) => void; prompt?: PluginSshPromptChannel; }) => Promise<{ jumpClient: unknown; via: string; }>`. Lower level: port knocking, jump hosts or proxy; sets config.sock.
- `ctx.ssh.poolKey`: `(pool: string, host: PluginSshHost) => Promise<string>`. The pool key withConnection would use, for clearing it.
- `ctx.ssh.prepare`: `(host: PluginSshHost, options: { purpose?: string; profile?: PluginSshProfile; client: unknown; serverHostId?: number; log?: (level: "info" | "warning" | "error", message: string) => void; interactive?: boolean; hostKeySocket?: unknown; }) => Promise<PluginSshPrepared>`. Lower level: fills an ssh2 config for a client the plugin drives itself, for transports with their own prompt flow.
- `ctx.ssh.probe`: `(hostId: number, options?: { port?: number; timeoutMs?: number; }) => Promise<boolean>`. Whether a TCP port answers through the host's jump host chain.
- `ctx.ssh.requiresSecret`: `(authType: string) => Promise<boolean>`. Whether an auth type carries a secret (drives "auth_required" flows).
- `ctx.ssh.resolveHost`: `(hostId: number, options?: { syncId?: string; }) => Promise<PluginSshHost>`. The host as the acting user may connect to it: RBAC, owner-key decryption, shared-host overrides and external secret references resolved, secrets included.
- `ctx.ssh.startInteraction`: `(interaction: string, request: { hostId: number; socket: unknown; requestOrigin: string; payload?: Record<string, unknown>; }) => Promise<void>`. Starts the browser step behind an `<interaction>_auth_required` message.
- `ctx.ssh.supportsBackground`: `(authType: string) => Promise<boolean>`. Whether an auth type can connect unattended, for polling.
- `ctx.ssh.transports.provide`: `(provider: PluginSshTransportProvider) => () => void`. Needs ssh:transport.
- `ctx.ssh.withConnection`: `<T, Client = unknown>(host: number | PluginSshHost, options: PluginSshConnectOptions & { pool: string; }, fn: (client: Client) => Promise<T>) => Promise<T>`. Borrows a pooled connection.

### ctx.sync

- `ctx.sync.host.accounts`: `{ list: () => Promise<SyncAccountInfo[]>; create: () => Promise<string>; setActive: (userId: string) => Promise<void>; activeId: () => Promise<string>; remove: (userId: string) => Promise<void>; }`. Desktop accounts: the local user and the replica user of each server.
- `ctx.sync.host.alerts`: `{ send: (alert: { title: string; body: string; severity: "info" | "warning" | "error"; category: string; dedupeKey: string; link?: { tab: string; }; }) => Promise<void>; }`
- `ctx.sync.host.desktop`: `{ applyProxy: (link: SyncLinkInfo) => Promise<void>; deviceName: () => string; connectionOrigin?: () => Promise<"local" | "remote">; }`
- `ctx.sync.host.embedded`: `boolean`. True on the desktop app's own backend.
- `ctx.sync.host.entities`: `{ list: () => SyncEntityInfo[]; get: (type: string) => SyncEntityInfo; ensureCore: () => Promise<void>; onChanged: (listener: () => void) => () => void; onLocalWrite: (listener: () => void) => () => void; idsOf?: (type: string, userId: string, syncIds: string[]) => Promise<Record<string, number>>; }`
- `ctx.sync.host.feed`: `{ withUserLock: <T>(userId: string, run: () => Promise<T>) => Promise<T>; changes: (userId: string, cursor: number, limit: number, types?: string[]) => Promise<{ records: { seq: number; entityType: string; syncId: string; revision: number; deleted: boolean; row: SyncRow; }[]; hasMore: boolean; nextCursor: number; entityTypes: { type: string; owner: string; order: number; readOnly: boolean; }[]; }>; parsePushOps: (body: unknown) => Promise<SyncPushOp[]>; applyPush: (userId: string, ops: SyncPushOp[]) => Promise<SyncPushResult[]>; listen: (userId: string, res: unknown) => Promise<() => void>; }`. The server side: what changed for an account and what a desktop pushed.
- `ctx.sync.host.hosts`: `{ findForSync: (userId: string, syncId: string) => Promise<{ id: number; name: string; }>; statusBySyncId: (userId: string) => Promise<Record<string, unknown>>; }`
- `ctx.sync.host.http`: `{ json: <T>(target: SyncRemoteTarget, pathname: string, request?: SyncRemoteRequest) => Promise<T>; fetch: (target: SyncRemoteTarget, pathname: string, request?: SyncRemoteRequest) => Promise<{ ok: boolean; status: number; body: AsyncIterable<Uint8Array<ArrayBufferLike>>; }>; normalizeServerUrl: (input: string) => string | Promise<string>; isRemoteError: (error: unknown) => error is SyncRemoteError; }`
- `ctx.sync.host.info`: `{ appName: () => Promise<string>; version: () => string; }`
- `ctx.sync.host.links`: `{ list: () => Promise<SyncLinkInfo[]>; get: (userId?: string) => Promise<SyncLinkInfo>; create: (link: SyncLinkCreate) => Promise<SyncLinkInfo>; update: (patch: Partial<Pick<SyncLinkInfo, "serverName" | "serverVersion" | "sessionToken" | "customHeaders" | "basicAuth" | "allowInvalidCertificate" | "clientCert" | "remoteUserId" | "remoteUsername" | "account" | "disabledTypes" | "options" | "knownTypes" | "cursor" | "status" | "lastError" | "lastSyncAt">>, userId?: string) => Promise<SyncLinkInfo>; remove: (userId?: string) => Promise<void>; }`. The linked server registry, kept in core so it is there before plugins.
- `ctx.sync.host.plugins`: `{ listForDesktop: () => Promise<{ plugins: SyncRemotePlugin[]; registryKeys: unknown; }>; sendPackage: (pluginId: string, res: unknown) => Promise<boolean>; mirror: (link: SyncLinkInfo) => Promise<void>; lastRemote: () => SyncRemotePlugin[] | Promise<SyncRemotePlugin[]>; localNames: () => Map<string, string> | Promise<Map<string, string>>; }`
- `ctx.sync.host.replica`: `{ resolvers: (userId: string, onMissing?: () => void) => unknown; loadRows: (type: string, userId: string, resolvers: unknown) => Promise<{ rows: Map<string, SyncWireRow>; failed: Set<string>; }>; loadRow: (type: string, userId: string, syncId: string, resolvers: unknown) => Promise<SyncWireRow>; writeRow: (type: string, userId: string, wire: SyncRow, resolvers: unknown) => Promise<void>; deleteRow: (type: string, userId: string, syncId: string) => Promise<void>; orderSelfReferences: (type: string, rows: SyncRow[]) => SyncRow[] | Promise<SyncRow[]>; counts: (userId: string) => Promise<Record<string, number>>; wipe: (userId: string) => Promise<void>; regenerateSyncIds: (userId: string) => Promise<void>; removeSharedCopies: (userId: string) => Promise<void>; records: { list: (userId: string) => Promise<Map<string, SyncRecordInfo>>; put: (userId: string, type: string, syncId: string, values: { revision: number; hash: string; deleted: boolean; }) => Promise<void>; setError: (userId: string, type: string, syncId: string, reason: string, hash: string) => Promise<void>; clearErrors: (userId: string) => Promise<void>; listErrors: (userId: string) => Promise<SyncRecordInfo[]>; deleteForUser: (userId: string) => Promise<void>; key: (type: string, syncId: string) => string; }; conflicts: { save: (userId: string, type: string, syncId: string, row: SyncRow, revision: number) => Promise<void>; list: (userId: string) => Promise<SyncConflictInfo[]>; get: (userId: string, id: number) => Promise<SyncConflictInfo>; delete: (userId: string, id: number) => Promise<void>; }; }`. Rows and bookkeeping of one local user's replica.
- `ctx.sync.host.sessions`: `{ issueDesktop: (userId: string, options: { days: number; deviceInfo: string; }) => Promise<string>; revoke: (sessionId: string) => Promise<void>; find: (sessionId: string) => Promise<{ expiresAt: string; deviceInfo: string; }>; findUser: (userId: string) => Promise<{ id: string; username: string; }>; verify: (token: string) => Promise<{ userId: string; sessionId?: string; }>; setCookie: (req: unknown, res: unknown, value: string, options?: { name?: string; days?: number; }) => void; clearCookie: (req: unknown, res: unknown, name?: string) => void; middleware: () => unknown; desktopOnly: () => unknown; }`
- `ctx.sync.provide`: `(provider: PluginSyncProvider) => () => void`. Needs sync:provide.
- `ctx.sync.registerEntity`: `(entity: SyncEntityRegistration) => void`

### ctx.system

- `ctx.system.publishHttpChallenge`: `(token: string, content: string) => Promise<() => void>`. Answers GET /.well-known/acme-challenge/<token> with `content` until the returned function is called or the plugin is disabled.
- `ctx.system.registerTlsRenewer`: `() => Promise<() => void>`. Tells core this plugin renews the certificate, so admin settings stop warning that nothing does.
- `ctx.system.reloadTls`: `() => Promise<PluginTlsReloadResult>`. Serves the certificate on disk without a restart.
- `ctx.system.tlsStatus`: `() => Promise<PluginTlsStatus>`
- `ctx.system.writeTlsCertificate`: `(certificatePem: string, privateKeyPem: string) => Promise<PluginTlsCertificateInfo>`. Replaces the served certificate and key.

### ctx.users

- `ctx.users.create`: `?(input: { username: string; displayName?: string; email?: string; }) => Promise<PluginManagedUser>`. Makes an account with no password and the user role, managed by this plugin.
- `ctx.users.delete`: `?(userId: string, options?: { successorUserId?: string; }) => Promise<void>`. Deletes an account.
- `ctx.users.findByEmail`: `?(email: string) => Promise<PluginManagedUser>`. Needs users:read.
- `ctx.users.findByUsername`: `?(username: string) => Promise<PluginManagedUser>`. Needs users:read.
- `ctx.users.get`: `?(userId: string) => Promise<PluginManagedUser>`. Needs users:read.
- `ctx.users.getLocale`: `(userId: string) => Promise<string>`. The user's UI language, like "zh_CN", or null when they never chose one.
- `ctx.users.listRoles`: `?() => Promise<PluginRoleSummary[]>`. Every role, for a role picker.
- `ctx.users.setAdmin`: `?(userId: string, isAdmin: boolean) => Promise<void>`. Makes an account an admin or takes it away.
- `ctx.users.setDisabled`: `?(userId: string, disabled: boolean, reason?: string) => Promise<void>`. Turns an account off (signed out everywhere, no sign in) or back on.
- `ctx.users.syncRoles`: `?(userId: string, roles: { desired: string[]; managed: string[]; }) => Promise<void>`. Gives the `desired` roles and takes away `managed` roles not in it.
- `ctx.users.update`: `?(userId: string, input: { username?: string; displayName?: string; email?: string; }) => Promise<PluginManagedUser>`. Changes the username, display name or email.

### ctx.ws

- `ctx.ws.route`: `(path: string, handler: PluginWebSocketHandler, options?: PluginWebSocketOptions) => void`
- `ctx.ws.upgrade`: `(path: string, handler: (request: unknown, socket: unknown, head: unknown, userId: string) => void, options?: PluginWebSocketOptions) => void`. Hands the raw upgrade to the plugin, for a library that insists on owning its own WebSocket server.

## Frontend: app

### app.api

- `app.api.delete`: `<T = unknown>(url: string, config?: unknown) => Promise<{ data: T; }>`
- `app.api.get`: `<T = unknown>(url: string, config?: unknown) => Promise<{ data: T; }>`
- `app.api.patch`: `<T = unknown>(url: string, body?: unknown, config?: unknown) => Promise<{ data: T; }>`
- `app.api.post`: `<T = unknown>(url: string, body?: unknown, config?: unknown) => Promise<{ data: T; }>`
- `app.api.put`: `<T = unknown>(url: string, body?: unknown, config?: unknown) => Promise<{ data: T; }>`

### app.apiFor

- `app.apiFor`: `(origin?: unknown) => PluginApiClient`. The same client for a resolved connection origin: "remote" reaches the desktop app's connected remote server, anything else is `api`.

### app.auth

- `app.auth.webauthn`: `(ceremonyId: string, extra?: Record<string, string | number | boolean>) => Promise<Record<string, unknown>>`

### app.confirm

- `app.confirm`: `(options: ConfirmRequest) => Promise<boolean>`. Asks a yes or no question over the main area.

### app.declareActionSlot

- `app.declareActionSlot`: `(slot: ActionSlotDefinition) => Disposer`

### app.deepLinks

- `app.deepLinks.onOpen`: `(listener: (link: DeepLinkEvent) => void) => () => void`

### app.desktop

- `app.desktop.available`: `boolean`. True inside the Termix desktop app.
- `app.desktop.onRemoteServerChange`: `(listener: () => void) => Disposer`. Called when the desktop app connects to or leaves a remote server.
- `app.desktop.remoteServerUrl`: `() => Promise<string>`. The remote server the desktop app is connected to for sync, or null outside the desktop app and while it runs standalone.

### app.docs

- `app.docs.open`: `(page?: string, anchor?: string) => void`. Opens a page in a new tab.
- `app.docs.page`: `(page?: string, anchor?: string) => string`. A page of the docs ("setup"), with an optional anchor.
- `app.docs.url`: `string`. The docs link, or null when the manifest has none.

### app.downloadFromApi

- `app.downloadFromApi`: `?(path: string, options?: { fileName?: string; }) => Promise<void>`. Saves a file from one of this plugin's own GET routes, like `/download?path=/var/log/syslog`.

### app.fetch

- `app.fetch`: `(path: string, init?: RequestInit) => Promise<Response>`. A raw fetch on /plugin-api/<id>/<path> with core's auth, for a response read as a stream (server-sent events), which `api` cannot do.

### app.frame

- `app.frame.available`: `true`
- `app.frame.role`: `"background" | "view"`

### app.getHost

- `app.getHost`: `(hostId: string | number) => PluginHostRecord`. A saved host from the shell's list, or undefined.

### app.guest

- `app.guest`: `boolean`. True on anonymous guest pages (a shared-session link).

### app.hasPermission

- `app.hasPermission`: `(permission: string) => Promise<boolean>`. Whether the current user holds a permission, for code outside a component.

### app.invokeAction

- `app.invokeAction`: `(id: string, ...args: unknown[]) => Promise<unknown>`

### app.listHosts

- `app.listHosts`: `() => Promise<PluginHostRecord[]>`. Every host the user can see, fetched now.

### app.manifest

- `app.manifest.author.name`: `string`
- `app.manifest.author.url`: `?string`
- `app.manifest.backend`: `?string`. Built backend entry, relative to the plugin root.
- `app.manifest.capabilities`: `string[]`. Catalog capability ids.
- `app.manifest.category`: `string`
- `app.manifest.contributes.actionSlots`: `?PluginActionSlot[]`
- `app.manifest.contributes.actions`: `?PluginActionContribution[]`
- `app.manifest.contributes.auth`: `?PluginAuthContribution`
- `app.manifest.contributes.dashboardCards`: `?PluginViewContribution[]`
- `app.manifest.contributes.guest`: `?boolean`. The frontend also runs on anonymous guest pages (shared-session and collab links), where it is activated with app.guest set.
- `app.manifest.contributes.guestViews`: `?string[]`. `?view=` names an anonymous guest page may open.
- `app.manifest.contributes.hostCapability`: `?HostCapabilityContribution | HostCapabilityContribution[]`. A host-editor checkbox backed by a boolean column on the host record.
- `app.manifest.contributes.hostSections`: `?PluginViewContribution[]`. Cards on the host page, filled with app.registerHostSection.
- `app.manifest.contributes.http`: `?PluginHttpContribution`
- `app.manifest.contributes.keybindingActions`: `?PluginKeybindingActionContribution[]`. Keybinding actions this plugin adds to Appearance > Keybindings, with the parameters a saved binding carries.
- `app.manifest.contributes.layouts`: `?PluginLayoutContribution[]`. Whole-app layouts.
- `app.manifest.contributes.mobile`: `?PluginMobileContribution`. How the plugin shows in the Termix mobile app.
- `app.manifest.contributes.operations`: `?PluginOperationsContribution`. What this plugin can do, for every surface to find on its own.
- `app.manifest.contributes.panels`: `?PluginViewContribution[]`
- `app.manifest.contributes.permissions`: `?PluginPermissionContribution[]`
- `app.manifest.contributes.protocols`: `?PluginProtocolContribution[]`. Connection protocols whose per-host login core stores, encrypts, shares, exports and syncs for this plugin, read back with ctx.credentials.resolveHostProtocol.
- `app.manifest.contributes.settings`: `?PluginSettingsContribution`
- `app.manifest.contributes.syncEntities`: `?string[]`. Wire names of the sync entities this plugin registers with ctx.sync.registerEntity, so a server can name them while the plugin is off and a desktop can list them in its sync settings.
- `app.manifest.contributes.tabs`: `?PluginTabContribution[]`
- `app.manifest.contributes.themes`: `?PluginThemeContribution[]`. Themes.
- `app.manifest.contributes.uiPresets`: `?Record<"simple" | "balanced" | "advanced", Record<string, unknown>>`. This plugin's Appearance defaults for each interface preset, read in the frontend with usePluginUiPreferences.
- `app.manifest.contributes.uses`: `?string[]`. Other plugins' action, slot and extension point ids this plugin calls, fills or extends.
- `app.manifest.dependencies`: `?Record<string, string>`. pluginId -> semver range.
- `app.manifest.description`: `string`
- `app.manifest.desktop`: `?PluginDesktopMode`. How a linked desktop treats this plugin.
- `app.manifest.docs`: `?string`. Where the plugin's docs live.
- `app.manifest.engine.api`: `string`. Semver range of the plugin API it needs, e.g.
- `app.manifest.engine.termix`: `string`. Semver range of Termix releases the plugin runs on, e.g.
- `app.manifest.env`: `?PluginEnvVar[]`. Environment variables the plugin reads.
- `app.manifest.features`: `?string[]`. Short lines listing what the plugin does, shown on its page.
- `app.manifest.frontend`: `?string`. Built frontend entry, relative to the plugin root.
- `app.manifest.icon`: `?string`
- `app.manifest.id`: `string`
- `app.manifest.license`: `string`
- `app.manifest.locales`: `?string`. Locales directory, relative to the plugin root.
- `app.manifest.name`: `string`
- `app.manifest.nativeDependencies`: `?string[]`. Bare npm package names carrying a native (.node) binding.
- `app.manifest.optionalDependencies`: `?Record<string, string>`. pluginId -> semver range.
- `app.manifest.platforms`: `?string[]`
- `app.manifest.provides`: `?PluginServiceProvide[]`
- `app.manifest.providesSecret`: `?PluginSecretProvide[]`
- `app.manifest.repository`: `?string`
- `app.manifest.requires`: `?PluginServiceRequire[]`
- `app.manifest.requiresSecret`: `?PluginSecretRequire[]`
- `app.manifest.runtime`: `?"desktop"`. "desktop": the plugin only loads on a desktop app's own embedded backend, never on a server.
- `app.manifest.sandbox.alwaysOn`: `?boolean`. Never stop the process when idle.
- `app.manifest.sandbox.events`: `?string[]`. Event topics this plugin listens to with ctx.events.on.
- `app.manifest.sandbox.memoryMb`: `?number`. Heap limit in MiB.
- `app.manifest.sandbox.registry`: `?string[]`. Registry keys this plugin fills with ctx.registry.provide.
- `app.manifest.sandbox.schedules`: `?PluginSandboxSchedule[]`. Repeating jobs.
- `app.manifest.sandbox.workers`: `?boolean`. The backend starts worker threads (plugin API 2.3).
- `app.manifest.version`: `string`
- `app.manifest.video`: `?string`. A YouTube link shown at the top of the plugin's page.

### app.onDispose

- `app.onDispose`: `(dispose: Disposer) => void`. Registered cleanup, run when the plugin is disabled.

### app.onSettingsChanged

- `app.onSettingsChanged`: `(listener: (change: { scope: "admin" | "user" | "host"; hostId?: number; }) => void) => Disposer`. Fires after this plugin's settings are saved from the settings screen or the host editor.

### app.openDiagnostics

- `app.openDiagnostics`: `?(options?: { pluginId?: string; }) => void`. Opens the diagnostics report page, where the person can download a report to attach to a bug report.

### app.pluginId

- `app.pluginId`: `string`

### app.registerAction

- `app.registerAction`: `(id: string, handler: ActionHandler, options?: { permission?: string; private?: boolean; }) => Disposer`

### app.registerCompanion

- `app.registerCompanion`: `(id: string, component: ComponentType<CompanionProps>, options?: CompanionOptions) => Disposer`. A panel that sits beside any host tab the options match (a terminal, a desktop, ...), bound to that tab's host.

### app.registerCompanionLayout

- `app.registerCompanionLayout`: `(tabType: string, resolve: (host: PluginHostRecord) => CompanionLayout) => Disposer`. Lets a plugin decide, per host, how the panel bar looks on one tab type.

### app.registerComponent

- `app.registerComponent`: `(id: string, component: ComponentType<Record<string, unknown>>) => Disposer`. Offers a component to other plugins and to core by id, rendered where they choose with `PluginComponent` from

### app.registerDashboardCard

- `app.registerDashboardCard`: `(card: DashboardCardContribution) => Disposer`

### app.registerExtension

- `app.registerExtension`: `(pointId: string, extension: ExtensionContribution) => Disposer`

### app.registerHostAction

- `app.registerHostAction`: `(action: HostActionContribution) => Disposer`

### app.registerHostBadge

- `app.registerHostBadge`: `(badge: HostBadgeContribution) => Disposer`

### app.registerHostContextMenuItem

- `app.registerHostContextMenuItem`: `(item: HostContextMenuItemContribution) => Disposer`

### app.registerHostEditorSection

- `app.registerHostEditorSection`: `(section: HostEditorSectionContribution) => Disposer`

### app.registerHostEditorToolbarItem

- `app.registerHostEditorToolbarItem`: `(item: HostDataContribution) => Disposer`. Adds a control to the host editor's toolbar.

### app.registerHostIcon

- `app.registerHostIcon`: `?(item: HostIconContribution) => Disposer`. A host's leading icon (see HostIconContribution).

### app.registerHostProtocol

- `app.registerHostProtocol`: `(protocol: HostProtocolContribution) => Disposer`

### app.registerHostSection

- `app.registerHostSection`: `(section: HostSectionContribution) => Disposer`. A card on the host page.

### app.registerHostStatusIndicator

- `app.registerHostStatusIndicator`: `(indicator: HostDataContribution) => Disposer`. Draws a host row's status.

### app.registerHostTreeChildren

- `app.registerHostTreeChildren`: `(provider: HostTreeChildrenContribution) => Disposer`. Lists containers, guests and the like under a host in host tree layouts.

### app.registerKeybindingAction

- `app.registerKeybindingAction`: `(action: KeybindingActionContribution) => Disposer`

### app.registerKeybindingDefault

- `app.registerKeybindingDefault`: `(binding: KeybindingDefaultContribution) => Disposer`

### app.registerLayout

- `app.registerLayout`: `(layout: LayoutContribution) => Disposer`. A whole-app layout.

### app.registerLoginMethod

- `app.registerLoginMethod`: `(method: LoginMethodContribution) => Disposer`

### app.registerOnboardingStep

- `app.registerOnboardingStep`: `(step: OnboardingStepContribution) => Disposer`. Adds a step to onboarding.

### app.registerPaletteEntry

- `app.registerPaletteEntry`: `(entry: PaletteEntryContribution) => Disposer`

### app.registerPaletteGroup

- `app.registerPaletteGroup`: `(group: PaletteGroupContribution) => Disposer`

### app.registerPanel

- `app.registerPanel`: `(id: string, component: ComponentType<PanelProps>, options?: PanelOptions) => Disposer`

### app.registerRailItem

- `app.registerRailItem`: `(item: RailItemContribution) => Disposer`

### app.registerSecondFactorUI

- `app.registerSecondFactorUI`: `(factor: SecondFactorContribution) => Disposer`

### app.registerSettingsComponent

- `app.registerSettingsComponent`: `(componentId: string, component: ComponentType<SettingsComponentProps>) => Disposer`

### app.registerSlotContribution

- `app.registerSlotContribution`: `(slotId: string, contribution: SlotContribution) => Disposer`

### app.registerSshAuthEditor

- `app.registerSshAuthEditor`: `(editor: SshAuthEditorContribution) => Disposer`

### app.registerTab

- `app.registerTab`: `(type: string, component: ComponentType<TabProps>, options?: TabOptions) => Disposer`

### app.requestSettingsChange

- `app.requestSettingsChange`: `?(request: SettingsChangeRequest) => Promise<SettingsChangeResult>`. Asks the person to change a plugin's admin or user settings, another plugin's included.

### app.serial

- `app.serial.available`: `boolean`. False when the browser has no Web Serial (Firefox, Safari, mobile).
- `app.serial.request`: `(options: SerialRequestOptions, events: { onData: (chunk: Uint8Array<ArrayBufferLike>) => void; onClose: () => void; }) => Promise<SerialPortHandle>`. Null when the person closed the picker without picking a port.

### app.session

- `app.session.reload`: `() => Promise<boolean>`
- `app.session.signOut`: `() => Promise<void>`

### app.settingsChangeFeatures

- `app.settingsChangeFeatures.listEdits`: `?boolean`. True on a core whose requestSettingsChange takes `edits`; an older core refuses a request without `values`.

### app.stepUp

- `app.stepUp`: `?() => Promise<boolean>`. Asks the person to prove a second factor in a prompt the shell owns, so the plugin never sees the code.

### app.t

- `app.t`: `(key: string, options?: string | Record<string, unknown>) => string`. Translates a key from the plugin's own locales, for code outside a component (a toast from activate).

### app.tabs

- `app.tabs.applyLayout`: `(layout: ShellLayout, options?: { name?: string; }) => Promise<{ skipped: string[]; }>`. Replaces the open tabs with a saved layout.
- `app.tabs.closeTab`: `(tabId: string) => void`
- `app.tabs.connectHost`: `(host: PluginHostRecord, type?: string) => void`. Connects to a host the way clicking it in the host list does: its default connection, or `type` when given.
- `app.tabs.getLayout`: `() => ShellLayout`. The current tabs and split layout, or null before the shell mounts.
- `app.tabs.onChange`: `(listener: () => void) => Disposer`. Called whenever tabs open, close or move.
- `app.tabs.onReady`: `(listener: () => void) => Disposer`. Called once the shell has restored its tabs after login.
- `app.tabs.openRailView`: `(id: string) => void`. Opens a rail view in the left sidebar.
- `app.tabs.openSingletonTab`: `(type: string, options?: OpenTabOptions) => void`
- `app.tabs.openTab`: `(host: PluginHostRecord, type: string, options?: OpenTabOptions) => void`

### app.toggleCompanion

- `app.toggleCompanion`: `(tab: PluginTabRecord, id?: string) => void`. Opens a companion on a tab, or closes it when it is showing.

### app.wsUrl

- `app.wsUrl`: `(path: string, options?: { origin?: unknown; }) => Promise<PluginWsTarget>`. WebSocket URL and auth subprotocols for /plugin-ws/<id>/<path>.

## UI kit: @termix-ssh/plugin-sdk/ui

### Components, hooks and functions

- `ACCENT_PRESET_COLORS`
- `APP_VERSION`
- `ActionSlot`
- `AddButton`
- `Alert`
- `AlertDescription`
- `AlertDialog`
- `AlertDialogAction`
- `AlertDialogCancel`
- `AlertDialogContent`
- `AlertDialogDescription`
- `AlertDialogFooter`
- `AlertDialogHeader`
- `AlertDialogOverlay`
- `AlertDialogPortal`
- `AlertDialogTitle`
- `AlertDialogTrigger`
- `AlertTitle`
- `AuthEnrollmentSections`
- `BackButton`
- `Badge`
- `BarSeries`
- `BrowserSignInDialog`
- `Button`
- `CORE_HOST_DEFAULTS`
- `CORE_NAMESPACE`
- `CREDENTIAL_ROW_FIELD_KEYS`
- `Card`
- `CardAction`
- `CardContent`
- `CardDescription`
- `CardFooter`
- `CardGridCanvas`
- `CardHeader`
- `CardMasonry`
- `CardTitle`
- `Checkbox`
- `ColumnCountStepper`
- `Command`
- `CommandEmpty`
- `CommandGroup`
- `CommandItem`
- `CommandList`
- `CommandPrimitive`
- `ComponentSlot`
- `ConnectionGate`
- `ConnectionLogPanel`
- `ConnectionLogProvider`
- `ConnectionScreen`
- `DASHBOARD_CARDS`
- `DEFAULT_FOLDER_COLOR`
- `DEFAULT_FOLDER_ICON`
- `DataSlot`
- `DataTable`
- `DataTableRow`
- `DataValues`
- `DataView`
- `DefaultsOnly`
- `Dialog`
- `DialogClose`
- `DialogContent`
- `DialogDescription`
- `DialogFooter`
- `DialogHeader`
- `DialogOverlay`
- `DialogPortal`
- `DialogTitle`
- `DialogTrigger`
- `DocsLink`
- `DropdownMenu`
- `DropdownMenuCheckboxItem`
- `DropdownMenuContent`
- `DropdownMenuGroup`
- `DropdownMenuItem`
- `DropdownMenuLabel`
- `DropdownMenuPortal`
- `DropdownMenuRadioGroup`
- `DropdownMenuRadioItem`
- `DropdownMenuSeparator`
- `DropdownMenuShortcut`
- `DropdownMenuSub`
- `DropdownMenuSubContent`
- `DropdownMenuSubTrigger`
- `DropdownMenuTrigger`
- `EmptyState`
- `FOLDER_COLORS`
- `FONT_SIZES`
- `Facts`
- `FakeSwitch`
- `Field`
- `FieldPair`
- `FolderIconEl`
- `ForeignInteractive`
- `ForeignOccluder`
- `ForeignSlot`
- `FormFooter`
- `FullScreenAppWrapper`
- `GroupHeading`
- `HexColorPicker`
- `HostDataItems`
- `HostDefaultBadge`
- `HostDefaultField`
- `HostDefaultsContext`
- `HostDotGroup`
- `HostFeatureFields`
- `HostKeyVerificationDialog`
- `HostLeadingIcon`
- `HostOnly`
- `HostTabEmbed`
- `HostTreeChildren`
- `IconPicker`
- `InfoGrid`
- `InlineView`
- `Input`
- `Kbd`
- `KbdKey`
- `KbdSeparator`
- `LANGUAGES`
- `Label`
- `LineChart`
- `ListBadge`
- `ListRow`
- `ListRowAction`
- `ListRowFolder`
- `LoadingState`
- `LookSettings`
- `MANAGE_REQUEST_EVENT`
- `MAX_PANES`
- `ManagerCardShell`
- `ManagerSearch`
- `Meter`
- `MetricCard`
- `MiniStat`
- `NativeView`
- `NoticePanel`
- `NumberField`
- `OPEN_PLUGINS_EVENT`
- `PANEL`
- `PRESETS`
- `PROMPT_BUTTON`
- `PROMPT_DESTRUCTIVE_BUTTON`
- `PROMPT_PRIMARY_BUTTON`
- `Pager`
- `PanePrompt`
- `PanelFrame`
- `PanelList`
- `PanelSearch`
- `PanelShell`
- `PanelToolbar`
- `PassphraseDialog`
- `PasswordInput`
- `PluginComponent`
- `PluginIcon`
- `PluginSettingsValidationError`
- `PluginViewPlaceholder`
- `Popover`
- `PopoverAnchor`
- `PopoverContent`
- `PopoverTrigger`
- `RadialGauge`
- `RefreshButton`
- `Repeater`
- `RobustClipboardProvider`
- `SSHAuthDialog`
- `SSH_AUTH_PROTOCOL`
- `ScrollArea`
- `ScrollBar`
- `SeamlessTileContext`
- `SecretField`
- `SectionCard`
- `Segmented`
- `Select`
- `Select2`
- `SelectContent`
- `SelectField`
- `SelectGroup`
- `SelectItem`
- `SelectLabel`
- `SelectScrollDownButton`
- `SelectScrollUpButton`
- `SelectSeparator`
- `SelectTrigger`
- `SelectValue`
- `Separator`
- `SettingRow`
- `SettingsFieldRow`
- `Sheet`
- `SheetClose`
- `SheetContent`
- `SheetDescription`
- `SheetFooter`
- `SheetHeader`
- `SheetTitle`
- `SheetTrigger`
- `ShellConfirmCapture`
- `SideNav`
- `SideNavItem`
- `Skeleton`
- `Slider`
- `Sparkline`
- `SplitLayoutMenu`
- `StatRow`
- `StatTile`
- `StatusBadge`
- `StatusDot`
- `SurfaceScope`
- `Switch`
- `SwitchRow`
- `TILE_COLUMNS`
- `TOOLBAR_FIT`
- `TOTPDialog`
- `TabStage`
- `TabStrip`
- `TagInput`
- `TextAreaField`
- `TextField`
- `Textarea`
- `TileColumn`
- `TileEditBar`
- `TileFrame`
- `TileGrid`
- `TilePicker`
- `TileStack`
- `TileWall`
- `ToolbarBand`
- `ToolbarSelect`
- `Tooltip`
- `TooltipContent`
- `TooltipProvider`
- `TooltipTrigger`
- `UI_AREA_KEYS`
- `UI_FONTS`
- `UsagePair`
- `VersionBadge`
- `ViewToggle`
- `WidgetTitle`
- `acceptUserInvite`
- `actionOrder`
- `activityTarget`
- `adminCreateUser`
- `adminCreateUserCredential`
- `adminCreateUserHost`
- `adminDeleteUserCredential`
- `adminDeleteUserHost`
- `adminExportUserData`
- `adminGetHostPassword`
- `adminGetUserCredentials`
- `adminGetUserHosts`
- `adminResetUserPassword`
- `adminUpdateUserCredential`
- `adminUpdateUserHost`
- `adminUpdateUserProfile`
- `appendTile`
- `applyAccentColor`
- `applyFontSize`
- `applyPresetSideEffects`
- `applyUiFont`
- `assignRoleToUser`
- `beginSplitDrag`
- `buildOriginWsUrl`
- `bulkUpdateSSHHosts`
- `canConfigureUpdates`
- `canJoinSplit`
- `cancelAdminHold`
- `challengeStepUp`
- `changeAppLanguage`
- `changePassword`
- `checkUserInvite`
- `clearLocalAdaptivePreferences`
- `cn`
- `copyToClipboard`
- `createApiKey`
- `createCredential`
- `createFrontendLogger`
- `createMyApiKey`
- `createQuickConnectHost`
- `createRole`
- `createSSHHost`
- `createUserInvite`
- `defaultConnectAction`
- `defaultCredentialRowFields`
- `defaultCredentialSidebarPreferences`
- `defaultHostRowFields`
- `defaultHostSidebarPreferences`
- `defaultValuesEqual`
- `deleteAccount`
- `deleteAllHostsInFolder`
- `deleteApiKey`
- `deleteCredential`
- `deleteOpenTab`
- `deleteRole`
- `deleteSSHHost`
- `deleteUser`
- `desktopUpdates`
- `disableUser`
- `docsUrl`
- `downloadAccessReviewCsv`
- `duplicateCredential`
- `enableUser`
- `enabledHostProtocols`
- `endSplitDrag`
- `filterPaletteItems`
- `findCoreHostDefault`
- `findMatchingKeybinding`
- `flowTiles`
- `getAccessReview`
- `getActiveSessions`
- `getAdaptiveResourceBudget`
- `getAdminHoldSettings`
- `getAdminHolds`
- `getAdminHostBypass`
- `getApiKeys`
- `getAuditLogActions`
- `getAuditLogs`
- `getBasePath`
- `getBranding`
- `getChannelReleases`
- `getConnectedRemoteApi`
- `getCredentialAccess`
- `getCredentialDetails`
- `getCredentialSidebarPreferences`
- `getCredentialStorage`
- `getCredentials`
- `getDatabaseHealth`
- `getDatabaseTransferUrl`
- `getDefaultConnectionTab`
- `getDeveloperMode`
- `getDeviceId`
- `getErrorMessage`
- `getExternalAutoProvision`
- `getExternalSignupApproval`
- `getFolderAccess`
- `getFolderAuthOverride`
- `getFolderDefaultsId`
- `getFolderDeviceAuth`
- `getHostAccess`
- `getHostAuthOverride`
- `getHostDefaultsLevel`
- `getHostDeviceAuth`
- `getHostEditorSection`
- `getHostKeyPolicy`
- `getHostPassword`
- `getHostPolicy`
- `getHostSidebarPreferences`
- `getHostTags`
- `getHttpsSettings`
- `getLiveHostStatus`
- `getLogLevel`
- `getMyApiKeys`
- `getNotificationPrivateEndpoints`
- `getPanel`
- `getPasswordLoginAllowed`
- `getPasswordResetAllowed`
- `getPermissionsCatalog`
- `getPluginAdminSettings`
- `getPluginHostSettings`
- `getPluginUserSettings`
- `getPlugins`
- `getPollingEnvironmentMultiplier`
- `getPreferredHostAction`
- `getRecentActivity`
- `getRegisteredDashboardCard`
- `getRegistrationAllowed`
- `getRoles`
- `getSSHFolders`
- `getSSHHosts`
- `getSecondFactorAfterExternalLogin`
- `getSessionTimeout`
- `getSessionTimeoutMinutes`
- `getSessions`
- `getStatusCheckSettings`
- `getStatusClasses`
- `getTabType`
- `getTlsStatus`
- `getUpdateChannel`
- `getUptime`
- `getUserInfo`
- `getUserList`
- `getUserPreferences`
- `getUserRoles`
- `getUserSecondFactors`
- `getVersionInfo`
- `globalShortcutHandler`
- `groupRailItems`
- `hasVisibleFields`
- `hostActionsFor`
- `hostBadgesFor`
- `hostEditorToolbarItemsFor`
- `hostIconsFor`
- `hostMenuItemsFor`
- `hostProtocolFlags`
- `hostSectionsFor`
- `hostStatusIndicatorsFor`
- `hostTreeChildrenFor`
- `hydrateLocalSharedHostAuth`
- `invalidateHostsAndStatusCaches`
- `invalidateServerStatusCache`
- `inviteLink`
- `isAdminHoldTicket`
- `isCoreRailView`
- `isElectron`
- `isFieldShown`
- `isMacPlatform`
- `isPersistentTabType`
- `isPrerelease`
- `isSessionTabType`
- `isSplitDragging`
- `isSplitTab`
- `isTabJumpHotkey`
- `linkExternalToPasswordAccount`
- `linkedServerUrl`
- `listHostActions`
- `listHostProtocols`
- `listHostSections`
- `listStepUpFactors`
- `listUserInvites`
- `loadPaletteGroup`
- `logoutUser`
- `makeHostSshSubTabs`
- `makeHostTabs`
- `makeUserAdmin`
- `mapCredentials`
- `markAdaptiveResourceUsed`
- `markTabSurfaceUsed`
- `moveRailItem`
- `moveSplitDrag`
- `normalizeLanguageCode`
- `notifySyncChanged`
- `openInSplit`
- `operationsApi`
- `pageOf`
- `paletteEntriesFor`
- `parseCustomKeybindings`
- `parseDataValue`
- `parseServerTime`
- `pluginKey`
- `pluginName`
- `pluginWsUrl`
- `preloadTabSurface`
- `previewHostDefaultsLevel`
- `promotableIds`
- `protocolEnabled`
- `protocolPort`
- `quickConnectTargets`
- `railItemLabel`
- `readFromClipboard`
- `recordHostActionPreference`
- `registerLayout`
- `registerTabCloseGuard`
- `releaseUrlFrom`
- `rem`
- `removeAdminStatus`
- `removeRoleFromUser`
- `removeTile`
- `renameCredentialFolder`
- `renameFolder`
- `reorderCredentials`
- `reorderFolders`
- `reorderSSHHosts`
- `reportBetaFeedbackUrl`
- `reportCoreIssueUrl`
- `requestFromLegacyEvent`
- `requestManage`
- `resetHostToDefaults`
- `resetRecentActivity`
- `resetUserSecondFactors`
- `resolveConnectionOrigin`
- `resolveHostDefaults`
- `resolveHostTabType`
- `resolveRemoteHostId`
- `revokeAllMyApiKeys`
- `revokeAllUserSessions`
- `revokeCredentialAccess`
- `revokeEveryoneSessions`
- `revokeFolderAccess`
- `revokeHostAccess`
- `revokeMyApiKey`
- `revokeSession`
- `revokeUserInvite`
- `rightDockableIds`
- `roleLabel`
- `runAdaptiveBackgroundTask`
- `runAdaptivePolling`
- `runHostAction`
- `runVisibleInterval`
- `sanitizeCredentialSidebarPreferences`
- `sanitizeHostSidebarPreferences`
- `sanitizeTiles`
- `saveCredentialSidebarPreferences`
- `saveHostDefaultsLevel`
- `saveHostSidebarPreferences`
- `saveHostTags`
- `saveUserPreferences`
- `setAdminHoldMinutes`
- `setAllPluginChannels`
- `setDeveloperMode`
- `setFolderAuthOverride`
- `setFolderDeviceAuth`
- `setHostAuthOverride`
- `setHostDeviceAuth`
- `setNotificationPrivateEndpoints`
- `setPluginOptions`
- `setUpdateChannel`
- `shareCredential`
- `shareFolder`
- `shareHost`
- `shell`
- `splitDefaultKey`
- `sshHostToHost`
- `statusTone`
- `tabIcon`
- `tabJumpHotkeyKeys`
- `takePendingManageRequest`
- `unlinkExternalFromPasswordAccount`
- `updateAdminHostBypass`
- `updateCredential`
- `updateCredentialStorage`
- `updateExternalAutoProvision`
- `updateExternalSignupApproval`
- `updateFolderMetadata`
- `updateHostAccess`
- `updateHostKeyPolicy`
- `updateHttpsSettings`
- `updateLogLevel`
- `updateMyProfile`
- `updatePasswordLoginAllowed`
- `updatePasswordResetAllowed`
- `updatePluginAdminSettings`
- `updatePluginHostSettings`
- `updatePluginUserSettings`
- `updateRegistrationAllowed`
- `updateRole`
- `updateSSHHost`
- `updateSecondFactorAfterExternalLogin`
- `updateSessionTimeout`
- `updateStatusCheckSettings`
- `uploadTlsCertificate`
- `usageBarColor`
- `usageColor`
- `useActionSlot`
- `useAdaptivePolling`
- `useAppTheme`
- `useAreaPreferences`
- `useBranding`
- `useChooseTheme`
- `useConfirm`
- `useConnectionGate`
- `useConnectionLog`
- `useDesktopLinked`
- `useDesktopUpdate`
- `useEditorDefaultKeys`
- `useForeignOccluder`
- `useHostActions`
- `useHostBadges`
- `useHostContextMenuItems`
- `useHostEditorSections`
- `useHostEditorToolbarItems`
- `useHostIcons`
- `useHostProtocols`
- `useHostSections`
- `useHostStatus`
- `useHostStatusIndicators`
- `useHostTreeChildrenProviders`
- `useInSeamlessTile`
- `useInstalledPlugins`
- `useIsDefaultsEditor`
- `useIsMobile`
- `useKeybindingActions`
- `useKeybindingDefaults`
- `useOptionalConnectionLog`
- `usePageVisibleInterval`
- `usePaged`
- `usePaletteEntries`
- `usePaletteGroups`
- `usePanels`
- `usePermissions`
- `usePluginDocsUrl`
- `usePluginHostSections`
- `usePluginStore`
- `useRailItems`
- `useRegisteredDashboardCards`
- `useSecondFactors`
- `useServerStatus`
- `useServerStatusMeta`
- `useShellController`
- `useSplitTargets`
- `useSshAuthEditors`
- `useSshAuthProviders`
- `useStatusColorScheme`
- `useSurfaceKind`
- `useTabHandlesVersion`
- `useTabs`
- `useTabsSafe`
- `useTheme`
- `useThemeOptions`
- `useUiPreference`
- `useUiPreferencesContext`
- `verifyStepUp`
- `waitForDefaultsJob`
- `withProtocolSettings`

### Types

- `AccessKind`
- `AccessRecord`
- `AccessReviewFilter`
- `AccessReviewRow`
- `ActiveSessionInfo`
- `AdminHold`
- `AdminHoldSettings`
- `AdminHoldTicket`
- `AdminSection`
- `ApiKey`
- `AuditLog`
- `AuditLogFilters`
- `AuthOverrideProtocol`
- `BarSeriesItem`
- `BarSeriesProps`
- `BrandingSettings`
- `ButtonProps`
- `ConfirmOptions`
- `ConnectionGateController`
- `ConnectionGateProps`
- `ConnectionOrigin`
- `ConnectionStage`
- `ConnectionStatus`
- `ConnectionUnavailable`
- `CreatedApiKey`
- `CreatedUserInvite`
- `Credential`
- `CredentialDensity`
- `CredentialPermissionLevel`
- `CredentialRowFields`
- `CredentialSidebarFilterState`
- `CredentialSidebarPreferences`
- `CredentialSortKey`
- `CredentialTrayTrigger`
- `CustomKeybinding`
- `DashboardCardId`
- `DataBar`
- `DataColumn`
- `DataLayout`
- `DataShape`
- `DataStat`
- `DataTone`
- `DataValue`
- `DefaultOverrides`
- `DesktopUpdateMode`
- `DesktopUpdateState`
- `DeviceLogin`
- `DocsLinkProps`
- `DocsPage`
- `EditingWidth`
- `FolderAccessRule`
- `FontSizeId`
- `ForeignSlotProps`
- `FullScreenAppPhase`
- `GridCardCatalogEntry`
- `GridColSpan`
- `GridColumns`
- `GridLayout`
- `GridSize`
- `GridSlot`
- `Host`
- `HostActionDef`
- `HostClickBehavior`
- `HostData`
- `HostDefaultsChange`
- `HostDefaultsContextValue`
- `HostDefaultsLevel`
- `HostDefaultsTarget`
- `HostDensity`
- `HostFeatureFieldsProps`
- `HostFolder`
- `HostGroupKey`
- `HostLock`
- `HostPolicy`
- `HostProtocolAuthInput`
- `HostProtocolDef`
- `HostProtocols`
- `HostRowFields`
- `HostSectionDef`
- `HostSidebarFilterState`
- `HostSidebarPreferences`
- `HostTrayTrigger`
- `HostTreeChild`
- `HostTreeChildrenGroup`
- `HostTreeChildrenResult`
- `HttpsSettings`
- `InfoItem`
- `KeyCombo`
- `KeybindingAction`
- `KeybindingActionDef`
- `KeybindingActionType`
- `LineChartSeries`
- `LinkedAccountInfo`
- `ListRowTone`
- `LogContext`
- `LogEntry`
- `MFAPromptMode`
- `ManageMode`
- `ManageRequest`
- `ManagerCardError`
- `NativeViewProps`
- `NewUserInvite`
- `OpenTabRecord`
- `PaletteItemDef`
- `PanelDensity`
- `PanelViewMode`
- `PermissionCatalogEntry`
- `PluginSettingsErrors`
- `PluginSettingsField`
- `PluginSummary`
- `ProxyNode`
- `RadialGaugeProps`
- `RailGroup`
- `RailItemDef`
- `RecentActivityItem`
- `ReleaseInfo`
- `ResolvedHostDefault`
- `Role`
- `SSHHost`
- `SSHHostData`
- `SSHHostWithStatus`
- `SharePermissionLevel`
- `ShareTarget`
- `SideNavEntry`
- `SortKey`
- `SparklineProps`
- `SplitOpenTarget`
- `SplitSummary`
- `StatusTone`
- `StatusValue`
- `SurfaceKind`
- `Tab`
- `TabShellCallbacks`
- `TabSplitAction`
- `TabStripItem`
- `TabType`
- `TextareaProps`
- `ThemeId`
- `TileGridProps`
- `TileKind`
- `TilePickerEntry`
- `TileSlot`
- `TlsStatus`
- `ToolsTab`
- `UiAreaKey`
- `UiFontId`
- `UiPreset`
- `UpdateChannelState`
- `UptimeInfo`
- `UserInvite`
- `UserPreferences`
- `UserProfile`
- `UserProfileUpdate`
- `UserRole`
- `UserSecondFactorSummary`
- `UserStatusFilter`
- `VersionInfo`
- `WebSocketConnectionTarget`

## Theme tokens

CSS variables every plugin screen gets.

- `--accent`: color
- `--accent-brand`: color
- `--accent-foreground`: color
- `--background`: color
- `--bg-base`: color
- `--border`: color
- `--border-base`: color
- `--canvas`: color
- `--card`: color
- `--card-foreground`: color
- `--chart-1`: color
- `--chart-2`: color
- `--chart-3`: color
- `--chart-4`: color
- `--chart-5`: color
- `--destructive`: color
- `--font-ui`: font
- `--foreground`: color
- `--foreground-secondary`: color
- `--input`: color
- `--muted`: color
- `--muted-foreground`: color
- `--overlay`: color
- `--popover`: color
- `--popover-foreground`: color
- `--primary`: color
- `--primary-foreground`: color
- `--radius`: length
- `--ring`: color
- `--secondary`: color
- `--secondary-foreground`: color
- `--sidebar`: color
- `--sidebar-accent`: color
- `--sidebar-accent-foreground`: color
- `--sidebar-border`: color
- `--sidebar-foreground`: color
- `--sidebar-primary`: color
- `--sidebar-primary-foreground`: color
- `--sidebar-ring`: color
- `--surface`: color
- `--surface-dim`: color
- `--terminal-bg`: color
- `--warning`: color

## Services

Ids for `ctx.services.get`.

- `ai.tasks`
- `automations.access`
- `coolify.client`
- `databases.logins`
- `dns.records`
- `docker.containers`
- `docker.events`
- `files.sftp`
- `fleets.access`
- `haw.vms`
- `homepage.items`
- `host-metrics.viewers`
- `network-topology.graph`
- `openbao-secrets.store`
- `out-of-band.power`
- `privileged-access.hosts`
- `remote-desktop.console`
- `reverse-proxy.endpoints`
- `sessions.live`
- `snippets.access`
- `storage-health.access`
- `terminal.history`
- `tunnels.access`
- `wake-on-lan.send`
- `workspaces.saved`

## Slots

Places on Termix's own screens a plugin can fill.

- `connections.sections`
- `credentials.badges`
- `credentials.rowActions`
- `dashboard.hostRow`
- `dashboard.hostRowBadge`
- `homepage.hostMetrics`
- `host-metrics.managers`
- `host-page.tiles`
- `hosts.importMenu`
- `shell.overlay`
- `tab.inline`
- `tab.menu`
- `tabbar.actions`
- `terminal.overlay`
- `terminal.sidePanel`
- `terminal.toolbar`
- `terminal.toolbarStatus`

## Uses

Ids a manifest can list under `uses`.

- `alerts.openChannels`
- `auth.enrollment`
- `files.openEditor`
- `files.openHost`
- `homepage.widgets`
- `host-metrics.managers`
- `remote-desktop.sidePanel`
- `session.remoteDisplay`
- `session.remoteDisplay.token`
- `shell.overlay`
- `shell.rightEdge`
- `snippets.extractInputs`
- `snippets.list`
- `terminal.listSessions`
- `terminal.open`
- `terminal.overlay`
- `terminal.resolveTheme`
- `terminal.sendToActive`
- `terminal.sendToSession`
- `terminal.sidePanel`
- `terminal.toolbar`
- `terminal.view`
- `tunnels.views`

## Actions

Ids for `app.invokeAction`.

- `alerts.openChannels`
- `files.openHost`
- `host-metrics.disk`
- `snippets.extractInputs`
- `snippets.list`
- `terminal.listSessions`
- `terminal.open`
- `terminal.resolveTheme`
- `terminal.sendToActive`
- `terminal.sendToSession`

## Extensions

Lists a plugin can add entries to.

- `homepage.widgets`
- `tunnels.views`

## Frame messages

The messages between a plugin screen and Termix are in `bridge-contract.json`. The SDK sends them for you.
