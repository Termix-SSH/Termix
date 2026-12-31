import {
  BellIcon,
  GraphIcon,
  DatabaseIcon,
  DeviceDesktopIcon,
  FileDirectoryIcon,
  MailIcon,
  InfoIcon,
  KeyIcon,
  ListUnorderedIcon,
  LockIcon,
  PackageIcon,
  PaintbrushIcon,
  PeopleIcon,
  PersonIcon,
  PlugIcon,
  PulseIcon,
  ServerIcon,
  ShieldCheckIcon,
  SidebarExpandIcon,
  SyncIcon,
  TerminalIcon,
  type Icon,
} from "@/components/icons";
import type { DocsPage } from "@/lib/docs";

export type PlaceGroup = "you" | "server" | "plugins";

/**
 * One setting a person can search for. Its label is
 * `settings.<place>.<id>` and its hint, when it has one, the same key with
 * `Hint` at the end.
 */
export interface SettingEntry {
  /** `<place>.<id>`, also the row's anchor. */
  id: string;
  /** Lives under the Advanced fold. */
  advanced?: boolean;
  /** Only admins have it. */
  admin?: boolean;
  /** Only in the desktop app. */
  desktop?: boolean;
  /** Only in a browser. */
  web?: boolean;
  permission?: string;
  /** Set when the label comes from somewhere else, like a feature manifest. */
  labelKey?: string;
  /** Extra words that should find it. */
  hintKey?: string;
}

/** Who sees a place: everyone, admins, or anyone holding one of these. */
type PlaceAudience = "anyone" | "admin" | { anyOf: string[] };

/** A built-in feature's manifest settings shown on a place. */
interface PlacedFields {
  feature: string;
  scope: "user" | "admin";
  /** Field keys that go under Advanced. */
  advanced?: string[];
  /** Only these keys, when the feature is split over more blocks. */
  only?: string[];
  /** The heading above them, when the place has more than one block. */
  headingKey?: string;
  docs?: DocsPage;
}

export interface PlaceDef {
  id: string;
  group: PlaceGroup;
  icon: Icon;
  audience: PlaceAudience;
  docs?: DocsPage;
  entries: SettingEntry[];
  fields?: PlacedFields[];
}

/**
 * `"name"` is a plain setting, `"name!"` sits under Advanced, `"name@"` is
 * only for admins, `"name^"` only in the desktop app and `"name~"` only in a
 * browser.
 */
function entries(
  place: string,
  list: string,
  labels: Record<string, string> = {},
): SettingEntry[] {
  const permissions: Record<string, string> = {
    "users.roles": "admin.roles.manage",
    "users.list": "admin.users.view",
    "users.invites": "admin.users.view",
    "users.accessReview": "admin.users.view",
    "security.auditLog": "admin.audit.view",
    "security.sessions": "admin.sessions.manage",
    "device.browserAlerts": "alerts.use",
    "device.browserAlertsLevel": "alerts.use",
    "device.browserAlertsHide": "alerts.use",
  };
  return list
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => {
      const name = raw.replace(/[!@^~]/g, "");
      const [labelKey, hintKey] = (labels[name] ?? "").split("|");
      return {
        id: `${place}.${name}`,
        permission: permissions[`${place}.${name}`],
        ...(raw.includes("!") ? { advanced: true } : {}),
        ...(raw.includes("@") ? { admin: true } : {}),
        ...(raw.includes("^") ? { desktop: true } : {}),
        ...(raw.includes("~") ? { web: true } : {}),
        ...(labelKey ? { labelKey } : {}),
        ...(hintKey ? { hintKey } : {}),
      };
    });
}

/** Labels for rows that reuse a key from somewhere else, as `label|hint`. */
const frame = (key: string) => `frame.layout.${key}|frame.layout.${key}Desc`;
const hostRow = (key: string) => `hosts.${key}|hosts.${key}Desc`;

export const PLACES: PlaceDef[] = [
  {
    id: "account",
    group: "you",
    icon: PersonIcon,
    audience: "anyone",
    docs: "account",
    entries: entries(
      "account",
      "profile password twoStep passkeys linkedLogins newDevice! sessions! loginHistory! apiKeys clearClipboard! yourData deleteAccount",
      {
        newDevice:
          "features.login-security.settings.user.newDeviceNotice.label|features.login-security.settings.user.newDeviceNotice.description",
        yourData: "settings.account.exportImport",
        sessions: "admin.sectionSessions",
        passkeys: "settings.account.passkeys|settings.account.securityKey",
      },
    ),
    fields: [{ feature: "telemetry", scope: "user" }],
  },
  {
    id: "look",
    group: "you",
    icon: PaintbrushIcon,
    audience: "anyone",
    docs: "appearance",
    entries: entries(
      "look",
      "theme accent uiFont ownTheme community density fontSize language hourFormat! dateOrder! timeZone! statusColors serverDefault@ serverThemes@ appName@! tagline@! logo@!",
      {
        accent: "accent.label|accent.hint",
        uiFont: "uiFont.label|uiFont.hint",
        density: "settings.look.density",
        ownTheme: "settings.look.ownTheme|settings.look.ownThemeHint",
        community: "communityThemes.title|communityThemes.hint",
      },
    ),
  },
  {
    id: "layout",
    group: "you",
    icon: SidebarExpandIcon,
    audience: "anyone",
    docs: "interfaceSettings",
    entries: entries(
      "layout",
      "tabBar toolRow sidebarSide bottomBar firstPage firstTool " +
        "pages! preset! osLogos! pluginBadges! hostMenuButton! openInTree! tabRefreshButton! tabCloseButton! confirmTabClose! showTabNumbers! tabTitleWidth! " +
        "everyoneDefaults@ everyonePreset@ everyoneLock@ everyonePages@",
      {
        pages: "frame.layout.pinnedPages",
        preset: "settings.interfaceDefaults.look",
        tabBar: frame("tabBar"),
        toolRow: frame("toolRow"),
        sidebarSide: frame("sidebarSide"),
        bottomBar: frame("bottomBar"),
        firstTool: frame("firstTool"),
        osLogos: frame("osLogos"),
        pluginBadges: frame("pluginBadges"),
        hostMenuButton: frame("hostMenuButton"),
        openInTree: frame("openInTree"),
        tabRefreshButton: frame("tabRefreshButton"),
        tabCloseButton: frame("tabCloseButton"),
        tabTitleWidth:
          "features.classic-layout.newUi.sidebar.userProfile.tabTitleWidth|features.classic-layout.newUi.sidebar.userProfile.tabTitleWidthDesc",
        everyoneDefaults: "settings.interfaceDefaults.setFor",
        everyonePreset:
          "settings.interfaceDefaults.look|settings.interfaceDefaults.lookHint",
        everyoneLock:
          "settings.interfaceDefaults.lock|settings.interfaceDefaults.lockHint",
        everyonePages: "settings.interfaceDefaults.apps",
      },
    ),
  },
  {
    id: "hosts",
    group: "you",
    icon: ListUnorderedIcon,
    audience: "anyone",
    docs: "interfaceSettings",
    entries: entries(
      "hosts",
      "density tags click clickOpens toolsMode doubleClick " +
        "address! username! port! pin! shared! badges! striped! folderPaths! closeOnOpen!",
      {
        density: "hosts.displayDensity",
        click: "hostTools.existingTabBehavior|hosts.hostClickBehaviorDesc",
        clickOpens: "hostTools.clickOpens|hostTools.clickOpensDesc",
        toolsMode: "hostTools.mode|hostTools.modeDesc",
        doubleClick: hostRow("openOnDoubleClick"),
        address: hostRow("showAddress"),
        username: hostRow("showUsername"),
        port: hostRow("showPort"),
        pin: hostRow("showPinIcon"),
        shared: hostRow("showSharedBadge"),
        badges: hostRow("showBadges"),
        striped: hostRow("stripedRows"),
        folderPaths: hostRow("showFolderPaths"),
        closeOnOpen: hostRow("closeOnOpen"),
      },
    ),
  },
  {
    id: "terminal",
    group: "you",
    icon: TerminalIcon,
    audience: "anyone",
    entries: [],
    fields: [
      {
        feature: "ssh-terminal",
        scope: "user",
        advanced: ["gpuRendering", "inlineImages", "zmodem", "ctrlVPaste"],
      },
      {
        feature: "snippets",
        scope: "user",
        headingKey: "settings.terminal.snippets",
        advanced: [
          "foldersCollapsed",
          "showCommands",
          "companionAutoOpen",
          "companionSide",
          "companionSize",
          "companionEdgeButton",
        ],
      },
      {
        feature: "remote-desktop",
        scope: "user",
        headingKey: "settings.terminal.remoteDesktop",
      },
    ],
  },
  {
    id: "files",
    group: "you",
    icon: FileDirectoryIcon,
    audience: "anyone",
    entries: [],
    fields: [
      {
        feature: "file-manager",
        scope: "user",
        advanced: ["transferConcurrency", "openExternallyTypes"],
      },
    ],
  },
  {
    id: "stats",
    group: "you",
    icon: PulseIcon,
    audience: "anyone",
    entries: [],
    fields: [
      {
        feature: "host-metrics",
        scope: "user",
        advanced: ["liveInterval", "backgroundGraceS"],
      },
    ],
  },
  {
    id: "shortcuts",
    group: "you",
    icon: KeyIcon,
    audience: "anyone",
    docs: "keybindings",
    entries: entries("shortcuts", "defaults custom fixed"),
  },
  {
    id: "alerts",
    group: "you",
    icon: BellIcon,
    audience: "anyone",
    entries: [],
    fields: [{ feature: "alerts", scope: "user" }],
  },
  {
    id: "sync",
    group: "you",
    icon: SyncIcon,
    audience: "anyone",
    entries: entries("sync", "accounts storageMode! resetLocal!"),
  },
  {
    id: "device",
    group: "you",
    icon: DeviceDesktopIcon,
    audience: "anyone",
    entries: entries(
      "device",
      "keepScreenOn~ browserAlerts~ browserAlertsLevel~ browserAlertsHide~ updates^ connectFrom^ closeToTray^ notifications^ startAtLogin^ hostShortcuts!^ shortcut!^ openLinks!^ hardwareAcceleration!^ keepWebLogins!^ lock^ lockAfter^ lockOnSleep^ lockBiometrics^",
      {
        updates: "desktopUpdates.mode",
        notifications: "deviceSystem.notifications",
        startAtLogin: "deviceSystem.startAtLogin",
        hostShortcuts: "deviceSystem.hostShortcuts",
        shortcut: "deviceSystem.shortcut",
      },
    ),
  },
  {
    id: "users",
    group: "server",
    icon: PeopleIcon,
    audience: { anyOf: ["admin.users.view", "admin.roles.manage"] },
    docs: "users",
    entries: entries(
      "users",
      "list invites roles accessReview adminHostAccess@",
      {
        list: "admin.sectionUsers",
        invites: "admin.sectionInvites|admin.invitesDescription",
        roles: "admin.sectionRoles",
        accessReview: "admin.sectionAccess",
        adminHostAccess: "admin.adminHostBypass|admin.adminHostBypassDesc",
      },
    ),
  },
  {
    id: "login",
    group: "server",
    icon: LockIcon,
    audience: "admin",
    docs: "adminGeneral",
    entries: entries(
      "login",
      "registration passwordLogin autoCreate approveNew message! minLength! checkBreached! passwordReset! sessionLength! secondFactorExternal!",
      {
        registration: "admin.allowRegistration|admin.allowRegistrationDesc",
        passwordLogin: "admin.allowPasswordLogin|admin.allowPasswordLoginDesc",
        message: "settings.login.message|settings.login.messageHint",
        minLength: "settings.login.minLength|settings.login.minLengthHint",
        checkBreached:
          "settings.login.checkBreached|settings.login.checkBreachedHint",
        passwordReset: "admin.allowPasswordReset|admin.allowPasswordResetDesc",
        autoCreate:
          "admin.externalAutoProvision|admin.externalAutoProvisionDesc",
        approveNew: "admin.signupApproval|admin.signupApprovalDesc",
        secondFactorExternal:
          "admin.secondFactorAfterExternalLogin|admin.secondFactorAfterExternalLoginDesc",
        sessionLength: "admin.sessionTimeout|admin.sessionTimeoutRange",
      },
    ),
    fields: [
      {
        feature: "login-security",
        scope: "admin",
        headingKey: "settings.login.sessions",
        only: [
          "idleTimeoutMinutes",
          "rememberDevice",
          "limitRemembered",
          "newDeviceNotice",
        ],
        advanced: ["rememberDevice", "limitRemembered", "newDeviceNotice"],
      },
      {
        feature: "login-security",
        scope: "admin",
        headingKey: "settings.login.twoStep",
        only: ["secondFactor", "connectFactor", "connectFactorMinutes"],
        advanced: ["connectFactor", "connectFactorMinutes"],
      },
      {
        feature: "sso",
        scope: "admin",
        headingKey: "settings.login.sso",
        docs: "singleSignOn",
        advanced: ["silentLoginDefault", "allowSelfLink"],
      },
      {
        feature: "webauthn",
        scope: "admin",
        headingKey: "settings.login.passkeys",
        advanced: ["passkeysOnSsoPage"],
      },
    ],
  },
  {
    id: "email",
    group: "server",
    icon: MailIcon,
    audience: "admin",
    entries: entries("email", "test privateHosts!", {
      test: "settings.email.test|settings.email.testHint",
      privateHosts:
        "admin.notificationPrivateEndpoints|admin.notificationPrivateEndpointsDesc",
    }),
    fields: [
      {
        feature: "alerts",
        scope: "admin",
        headingKey: "settings.place.email",
        advanced: ["retentionDays"],
      },
    ],
  },
  {
    id: "security",
    group: "server",
    icon: ShieldCheckIcon,
    audience: { anyOf: ["admin.sessions.manage", "admin.audit.view"] },
    docs: "auditLog",
    entries: entries(
      "security",
      "apiKeys@ tls@ forceHttps@ trustHostKeys@ credentialStorage@! adminWait@! allowedAddresses@! scanPublic@! newSignInKey@! newEncryptionKey@! sessions auditLog auditForwarding@",
      {
        auditLog: "admin.sectionAuditLog",
        auditForwarding:
          "features.audit-tools.forwarding.title|features.audit-tools.forwarding.hint",
        sessions: "admin.sectionSessions",
        apiKeys: "admin.sectionApiKeys",
        tls: "admin.sectionSsl|admin.sslDescription",
        forceHttps: "admin.forceHttps|admin.forceHttpsDesc",
        trustHostKeys: "admin.hostKeyTrust|admin.hostKeyTrustDesc",
        credentialStorage:
          "admin.credentialStorage|admin.credentialStorageDesc",
      },
    ),
    fields: [
      {
        feature: "homepage",
        scope: "admin",
        headingKey: "settings.security.dashboardAccess",
      },
    ],
  },
  {
    id: "connections",
    group: "server",
    icon: ServerIcon,
    audience: "admin",
    docs: "hostDefaults",
    entries: entries("connections", "hostDefaults hostTags", {
      hostTags: "admin.hostTags|admin.hostTagsDesc",
    }),
    fields: [
      {
        feature: "ssh-terminal",
        scope: "admin",
        headingKey: "settings.connections.terminal",
        advanced: [
          "touchInput",
          "imageStorageMode",
          "imageLocalDir",
          "imageHostPath",
          "imageTtlMs",
          "imageMaxCount",
          "imageMaxBytes",
          "imageStorageTest",
          "x11Display",
        ],
      },
      {
        feature: "remote-desktop",
        scope: "admin",
        headingKey: "settings.connections.remoteDesktop",
        advanced: [
          "rustdeskIdServer",
          "rustdeskRelayServer",
          "rustdeskKey",
          "moonlightUrl",
          "moonlightUsername",
          "moonlightPassword",
          "moonlightIgnoreCert",
        ],
      },
      {
        feature: "web-endpoint",
        scope: "admin",
        headingKey: "settings.connections.webPages",
        advanced: ["allowServerTargets"],
      },
      {
        feature: "docker",
        scope: "admin",
        headingKey: "settings.connections.docker",
      },
      {
        feature: "host-metrics",
        scope: "admin",
        headingKey: "settings.connections.stats",
        advanced: [
          "metricsInterval",
          "historyRetentionDays",
          "liveEnabled",
          "liveMinInterval",
        ],
      },
      {
        feature: "host-status",
        scope: "admin",
        headingKey: "settings.connections.status",
        advanced: ["intervalSeconds", "historyDays"],
      },
      {
        feature: "opkssh",
        scope: "admin",
        headingKey: "settings.connections.opkssh",
        advanced: ["redirectUri"],
      },
      {
        feature: "vault",
        scope: "admin",
        headingKey: "settings.connections.sshCertificates",
        advanced: ["redirectUri", "privateHosts"],
      },
      {
        feature: "secret-sources",
        scope: "admin",
        headingKey: "settings.connections.secretSources",
        advanced: ["privateEndpoints"],
      },
      {
        feature: "tailscale",
        scope: "admin",
        headingKey: "settings.connections.tailscale",
        advanced: ["privateHosts"],
      },
    ],
  },
  {
    id: "updates",
    group: "server",
    icon: PackageIcon,
    audience: "admin",
    docs: "updating",
    entries: entries("updates", "releases betas feedback pluginBetas", {
      releases: "settings.updates.thisVersion",
      betas: "settings.updates.termixBetas",
      pluginBetas: "settings.updates.allPlugins",
    }),
  },
  {
    id: "plugins",
    group: "server",
    icon: PlugIcon,
    audience: "admin",
    entries: entries("plugins", "open developerMode!", {
      developerMode:
        "plugins.manager.developer.title|plugins.manager.developer.hint",
    }),
  },
  {
    id: "data",
    group: "server",
    icon: DatabaseIcon,
    audience: "admin",
    docs: "adminDatabase",
    entries: entries("data", "backup database! trash"),
    fields: [
      {
        feature: "sync",
        scope: "admin",
        headingKey: "settings.data.sync",
        advanced: ["alertOnSiteErrors"],
      },
      {
        feature: "session-recording",
        scope: "admin",
        headingKey: "features.session-recording.settings.title",
        advanced: [
          "recordTypedKeys",
          "folder",
          "encryptRecordings",
          "alertOnAccess",
        ],
      },
      {
        feature: "session-sharing",
        scope: "admin",
        headingKey: "features.session-sharing.plugin.name",
        advanced: ["publicUrl"],
      },
    ],
  },
  {
    id: "usage",
    group: "server",
    icon: GraphIcon,
    audience: "admin",
    entries: [],
    fields: [{ feature: "telemetry", scope: "admin" }],
  },
  {
    id: "about",
    group: "server",
    icon: InfoIcon,
    audience: "anyone",
    entries: entries(
      "about",
      "version reportBug diagnostics@ updateCheck! logLevel@!",
      {
        reportBug: "dashboard.reportBug",
        diagnostics: "settings.diagnostics",
        logLevel: "admin.logLevel",
      },
    ),
  },
];

export function getPlace(id: string): PlaceDef | undefined {
  return PLACES.find((place) => place.id === id);
}

/** The place that shows a built-in feature's settings for this scope. */
export function placeOfFeature(
  feature: string,
  scope?: "user" | "admin",
): string | undefined {
  return PLACES.find((place) =>
    place.fields?.some(
      (fields) =>
        fields.feature === feature && (!scope || fields.scope === scope),
    ),
  )?.id;
}

export interface Viewer {
  isAdmin: boolean;
  isDesktop: boolean;
  has: (permission: string) => boolean;
}

export function canSeePlace(place: PlaceDef, viewer: Viewer): boolean {
  if (place.audience === "anyone") return true;
  if (viewer.isAdmin) return true;
  if (place.audience === "admin") return false;
  return place.audience.anyOf.some((permission) => viewer.has(permission));
}

export function canSeeEntry(entry: SettingEntry, viewer: Viewer): boolean {
  if (entry.permission && !viewer.isAdmin && !viewer.has(entry.permission))
    return false;
  if (entry.admin && !viewer.isAdmin) return false;
  if (entry.desktop && !viewer.isDesktop) return false;
  if (entry.web && viewer.isDesktop) return false;
  return true;
}

/** Plain users see About with their own settings. */
export function groupOf(place: PlaceDef, viewer: Viewer): PlaceGroup {
  if (place.id === "about" && !viewer.isAdmin) return "you";
  return place.group;
}

export function labelKeyOf(entry: SettingEntry): string {
  return entry.labelKey ?? `settings.${entry.id}`;
}

export function anchorOf(id: string): string {
  return `setting-${id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}
