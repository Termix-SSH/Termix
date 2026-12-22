import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type Ref,
} from "react";
import {
  BroadcastIcon,
  CommentDiscussionIcon,
  CursorIcon,
  DeviceDesktopIcon,
  LinkExternalIcon,
  MirrorIcon,
  PlayIcon,
} from "@/components/icons";
import {
  invokeAction,
  useTranslation,
  type HostEditorSectionProps,
  type PluginHostRecord,
  type QuickConnectOptions,
  type StandaloneViewProps,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import { HostFeatureFields } from "@/settings/HostPluginSections";
import { SectionCard } from "@/components/section-card";
import { isElectron } from "@/lib/electron";
import { toast } from "sonner";
import type { GuacamoleAppHandle, OpenScreen } from "./GuacamoleApp";
import type { MoonlightAppHandle } from "./MoonlightApp";
import { editHostAction } from "@/components/connection/connection-status";
import { GuacdCheck } from "./GuacdCheck";
import {
  getGuacamoleTokenFromHost,
  getGuacdStatus,
  nativeRdpAvailable,
  openNativeRdp,
  setRemoteDesktopApp,
} from "./guacamole-api";
import { waitForGuacamoleConnectionId } from "./guacamole-session-id";
import { quickConnectGuacHost } from "./quick-connect-guac-host";
import {
  REMOTE_DESKTOP_SIDE_PANEL_SLOT,
  REMOTE_DESKTOP_TOOLBAR_SLOT,
} from "./toolbar-items";
import { HostToolbarCard } from "./HostToolbarCard";
import {
  DEFAULT_PORT,
  ENABLE_KEY,
  PORT_KEY,
  hostRemoteOptions,
  isQuickConnectHost,
  protocolEnabled,
  type Protocol,
  rdpDomain,
  type RemoteHostLogin,
} from "./host-remote";
import { remoteDesktopForm } from "./remote-form";
import { RemoteSessionsCard } from "./RemoteSessionsCard";

// The session view, the display and the editor tabs load only when used.
const GuacamoleApp = lazy(() => import("./GuacamoleApp"));
const MoonlightApp = lazy(() => import("./MoonlightApp"));
const GuacamoleDisplay = lazy(() =>
  import("./GuacamoleDisplay").then((m) => ({ default: m.GuacamoleDisplay })),
);
const SharedScreen = lazy(() =>
  import("./SharedScreen").then((m) => ({ default: m.SharedScreen })),
);
const HostEditorRdpTab = lazy(() =>
  import("./HostEditorRdpTab").then((m) => ({
    default: m.HostEditorRdpTab,
  })),
);
const HostEditorVncTab = lazy(() =>
  import("./HostEditorVncTab").then((m) => ({
    default: m.HostEditorVncTab,
  })),
);
const HostEditorTelnetTab = lazy(() =>
  import("./HostEditorTelnetTab").then((m) => ({
    default: m.HostEditorTelnetTab,
  })),
);

const HostEditorRustdeskTab = lazy(() =>
  import("./HostEditorRustdeskTab").then((m) => ({
    default: m.HostEditorRustdeskTab,
  })),
);

const HostEditorMoonlightTab = lazy(() =>
  import("./HostEditorMoonlightTab").then((m) => ({
    default: m.HostEditorMoonlightTab,
  })),
);

const PROTOCOLS: {
  id: Protocol;
  titleKey: string;
  descriptionKey: string;
  paletteKey: string;
  icon: ComponentType<{ className?: string }>;
  priority: number;
  order: number;
  quickConnect?: QuickConnectOptions;
}[] = [
  {
    id: "rdp",
    titleKey: "hosts.tabRdp",
    descriptionKey: "hosts.remoteDesktop",
    paletteKey: "palette.connectRdp",
    icon: DeviceDesktopIcon,
    priority: 50,
    order: 100,
    quickConnect: { showDomain: true },
  },
  {
    id: "vnc",
    titleKey: "hosts.tabVnc",
    descriptionKey: "hosts.virtualNetwork",
    paletteKey: "palette.connectVnc",
    icon: CursorIcon,
    priority: 40,
    order: 110,
    quickConnect: {},
  },
  {
    id: "ard",
    titleKey: "hosts.tabArd",
    descriptionKey: "hosts.appleScreenSharing",
    paletteKey: "palette.connectArd",
    icon: MirrorIcon,
    priority: 35,
    order: 115,
    quickConnect: {},
  },
  {
    id: "rustdesk",
    titleKey: "hosts.tabRustdesk",
    descriptionKey: "hosts.rustdeskDescription",
    paletteKey: "palette.connectRustdesk",
    icon: BroadcastIcon,
    priority: 32,
    order: 117,
    // An address with a dot or colon connects by direct IP, else it is an ID.
    quickConnect: {
      addressLabelKey: "hosts.rustdesk.quickAddress",
      addressHintKey: "hosts.rustdesk.quickAddressHint",
      noPort: true,
      noUsername: true,
      fields: [
        {
          key: "rustdeskIdServer",
          labelKey: "hosts.rustdesk.idServer",
          hintKey: "hosts.rustdesk.serverDesc",
          advanced: true,
        },
        {
          key: "rustdeskRelayServer",
          labelKey: "hosts.rustdesk.relayServer",
          advanced: true,
        },
        {
          key: "rustdeskKey",
          labelKey: "hosts.rustdesk.key",
          hintKey: "hosts.rustdesk.keyDesc",
          advanced: true,
        },
        {
          key: "rustdeskAllowPlain",
          kind: "switch",
          labelKey: "hosts.rustdesk.allowPlain",
          hintKey: "hosts.rustdesk.unencryptedNote",
          advanced: true,
        },
      ],
    },
  },
  {
    id: "moonlight",
    titleKey: "hosts.tabMoonlight",
    descriptionKey: "hosts.moonlightDescription",
    paletteKey: "palette.connectMoonlight",
    icon: PlayIcon,
    priority: 31,
    order: 118,
    // No Quick Connect: the PC has to be picked and paired on a saved host.
  },
  {
    id: "telnet",
    titleKey: "hosts.tabTelnet",
    descriptionKey: "hosts.unencryptedShell",
    paletteKey: "palette.connectTelnet",
    icon: CommentDiscussionIcon,
    priority: 30,
    order: 120,
    quickConnect: {},
  },
];

function RemoteDesktopTab({
  tab,
  host,
  isVisible,
  handleRef,
  shell,
}: TabProps) {
  const record: RemoteHostLogin | undefined = host;
  return (
    <Suspense fallback={null}>
      <GuacamoleApp
        ref={handleRef as Ref<GuacamoleAppHandle>}
        hostId={String(host?.id ?? "")}
        tabId={tab.id}
        protocol={tab.type as Protocol}
        isVisible={isVisible}
        onEditHost={editHostAction(shell, host?.id)}
        quickConnectHost={
          record && isQuickConnectHost(record)
            ? quickConnectGuacHost(record, tab.type as Protocol)
            : undefined
        }
      />
    </Suspense>
  );
}

/**
 * The session tab for a screen another feature opens, registered as
 * "remote-desktop.screen". It has no host row, only a name and an address.
 */
function RemoteScreen({
  name,
  detail,
  openScreen,
  tabId,
  isVisible,
  handleRef,
}: {
  name: string;
  detail: string;
  openScreen: OpenScreen;
  tabId: string;
  isVisible: boolean;
  handleRef?: Ref<GuacamoleAppHandle>;
}) {
  const [host] = useState(() => ({ name, ip: detail }));
  return (
    <Suspense fallback={null}>
      <GuacamoleApp
        ref={handleRef}
        hostId="0"
        tabId={tabId}
        protocol="vnc"
        isVisible={isVisible}
        quickConnectHost={host}
        openScreen={openScreen}
      />
    </Suspense>
  );
}

function MoonlightTab({ tab, host, isVisible, handleRef, shell }: TabProps) {
  return (
    <Suspense fallback={null}>
      <MoonlightApp
        ref={handleRef as Ref<MoonlightAppHandle>}
        hostId={String(host?.id ?? "")}
        tabId={tab.id}
        isVisible={isVisible}
        onEditHost={editHostAction(shell, host?.id)}
      />
    </Suspense>
  );
}

function MoonlightStandalone({ hostId }: StandaloneViewProps) {
  return (
    <Suspense fallback={null}>
      <MoonlightApp hostId={hostId} />
    </Suspense>
  );
}

function RemoteDesktopStandalone({ hostId, view }: StandaloneViewProps) {
  return (
    <Suspense fallback={null}>
      <GuacamoleApp hostId={hostId} protocol={view as Protocol} />
    </Suspense>
  );
}

/** What another plugin draws a stream with. */
function RemoteDisplay({
  token,
  connectionOrigin,
  protocol,
  isVisible,
  onConnect,
  onError,
}: {
  token: string;
  connectionOrigin?: "local" | "remote";
  protocol: Protocol;
  isVisible: boolean;
  onConnect?: () => void;
  onError?: (error: string) => void;
}) {
  return (
    <Suspense fallback={null}>
      <GuacamoleDisplay
        connectionConfig={{ token, protocol, type: protocol, connectionOrigin }}
        isVisible={isVisible}
        onConnect={onConnect}
        onError={onError}
      />
    </Suspense>
  );
}

function SectionNotes() {
  const { t } = useTranslation();
  return (
    <SectionCard title={t("hosts.remoteDesktopNotes")} icon={null}>
      <div className="flex flex-col gap-2 text-small text-fg-dim">
        <p>{t("hosts.userDefaultsNote")}</p>
        {isElectron() && <p>{t("hosts.connectionOriginNote")}</p>}
      </div>
    </SectionCard>
  );
}

/**
 * The Wake-on-LAN address a host keeps, the default for a session's wake
 * packet. Null while that plugin is off.
 */
function useWakeOnLanMac(hostId: string | undefined): string | null {
  const [mac, setMac] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!hostId) {
      setMac(null);
      return;
    }
    invokeAction("wakeOnLan.macAddress", hostId)
      .then((value) => {
        if (active) setMac(typeof value === "string" && value ? value : null);
      })
      .catch(() => {
        if (active) setMac(null);
      });
    return () => {
      active = false;
    };
  }, [hostId]);
  return mac;
}

// Only on SDK 2.10.0 types; older cores leave it unset, which means all.
function isAdvanced(props: HostEditorSectionProps): boolean {
  return (props as { advanced?: boolean }).advanced !== false;
}

// Core's host editor shows the connection and login cards on their own.
function isBasic(props: HostEditorSectionProps): boolean {
  return (props as { part?: string }).part !== "rest";
}

function RdpSection(props: HostEditorSectionProps) {
  const { form, setField, setGuacField } = remoteDesktopForm(props);
  const macAddress = useWakeOnLanMac(props.host?.id);
  return (
    <>
      <HostEditorRdpTab
        advanced={isAdvanced(props)}
        basic={isBasic(props)}
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        host={{ macAddress }}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      {isAdvanced(props) && <SectionNotes />}
    </>
  );
}

function VncSection(props: HostEditorSectionProps) {
  const { form, setField, setGuacField } = remoteDesktopForm(props);
  const macAddress = useWakeOnLanMac(props.host?.id);
  return (
    <>
      <HostEditorVncTab
        advanced={isAdvanced(props)}
        basic={isBasic(props)}
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        host={{ macAddress }}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      {isAdvanced(props) && <SectionNotes />}
    </>
  );
}

function ArdSection(props: HostEditorSectionProps) {
  const { form, setField, setGuacField } = remoteDesktopForm(props);
  const macAddress = useWakeOnLanMac(props.host?.id);
  return (
    <>
      <HostEditorVncTab
        advanced={isAdvanced(props)}
        basic={isBasic(props)}
        variant="ard"
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        host={{ macAddress }}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      {isAdvanced(props) && <SectionNotes />}
    </>
  );
}

function TelnetSection(props: HostEditorSectionProps) {
  const { form, setField, setGuacField } = remoteDesktopForm(props);
  return (
    <>
      <HostEditorTelnetTab
        advanced={isAdvanced(props)}
        basic={isBasic(props)}
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      {isAdvanced(props) && <SectionNotes />}
    </>
  );
}

function RustdeskSection(props: HostEditorSectionProps) {
  const { form, setField, setGuacField } = remoteDesktopForm(props);
  return (
    <>
      <HostEditorRustdeskTab
        advanced={isAdvanced(props)}
        basic={isBasic(props)}
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      {isAdvanced(props) && <SectionNotes />}
    </>
  );
}

function MoonlightSection(props: HostEditorSectionProps) {
  const { form, setField } = remoteDesktopForm(props);
  const host = props.form as {
    ip?: string;
    connectionOrigin?: "local" | "remote" | null;
  };
  return (
    <>
      <HostEditorMoonlightTab
        basic={isBasic(props)}
        form={form}
        setField={setField}
        address={String(host?.ip ?? "").trim()}
        connectionOrigin={host?.connectionOrigin}
      />
      {isAdvanced(props) && (
        <HostToolbarCard form={form} setField={setField} buttons={false} />
      )}
    </>
  );
}

/**
 * The defaults editor's remote desktop section: the display settings and the
 * toolbar, which every host follows unless its own guacd settings say
 * otherwise. A host edits these in its protocol tabs instead.
 */
function DisplayDefaultsSection(props: HostEditorSectionProps) {
  const { t } = useTranslation();
  const { form, setField } = remoteDesktopForm(props);
  return (
    <>
      <SectionCard title={t("settings.host.displayGroup")} icon={null}>
        <HostFeatureFields form={props.form} updateForm={props.updateForm} />
      </SectionCard>
      <HostToolbarCard form={form} setField={setField} />
    </>
  );
}

const SECTIONS: Record<Protocol, ComponentType<HostEditorSectionProps>> = {
  rdp: RdpSection,
  vnc: VncSection,
  ard: ArdSection,
  rustdesk: RustdeskSection,
  moonlight: MoonlightSection,
  telnet: TelnetSection,
};

/** Editor tabs load on first open, so each section waits for them. */
function withSuspense(
  Section: ComponentType<HostEditorSectionProps>,
): ComponentType<HostEditorSectionProps> {
  return function SuspendedSection(props: HostEditorSectionProps) {
    return (
      <Suspense fallback={null}>
        <Section {...props} />
      </Suspense>
    );
  };
}

function registerNativeRdp(app: TermixApp): void {
  let disposed = false;
  app.onDispose(() => {
    disposed = true;
  });
  void nativeRdpAvailable().then((available) => {
    if (disposed || !available) return;
    app.registerHostAction({
      id: "rdp-native",
      titleKey: "hosts.openNativeRdp",
      icon: LinkExternalIcon,
      kind: "open",
      order: 105,
      when: (host) => protocolEnabled(host, "rdp"),
      run: (host) => {
        const record: RemoteHostLogin = host;
        void openNativeRdp({
          hostId: Number(record.id) || undefined,
          host: String(record.ip ?? ""),
          port: hostRemoteOptions(record).rdpPort,
          username: record.protocolAuth?.rdp?.username ?? undefined,
          domain: rdpDomain(record),
        })
          .then((result) => {
            if (result.success) toast.success(app.t("hosts.nativeRdpOpened"));
            else toast.error(result.error || app.t("hosts.nativeRdpFailed"));
          })
          .catch(() => toast.error(app.t("hosts.nativeRdpFailed")));
      },
    });
  });
}

function registerHostSurfaces(app: TermixApp): void {
  for (const protocol of PROTOCOLS) {
    const when = (host: PluginHostRecord) => protocolEnabled(host, protocol.id);

    app.registerHostProtocol({
      id: protocol.id,
      settingKey: ENABLE_KEY[protocol.id],
      portKey: PORT_KEY[protocol.id],
      defaultPort: DEFAULT_PORT[protocol.id],
      titleKey: protocol.titleKey,
      descriptionKey: protocol.descriptionKey,
      connectionOriginNoteKey:
        protocol.id === "moonlight"
          ? "hosts.connectionOriginMoonlightNote"
          : "hosts.connectionOriginGuacamoleNote",
      icon: protocol.icon,
      order: protocol.order,
      quickConnect: protocol.quickConnect,
    });

    app.registerHostAction({
      id: protocol.id,
      titleKey: protocol.titleKey,
      icon: protocol.icon,
      kind: "connect",
      priority: protocol.priority,
      order: protocol.order,
      tabType: protocol.id,
      copyUrlView: protocol.id,
      when,
    });

    app.registerPaletteEntry({
      id: `remote-desktop.${protocol.id}`,
      titleKey: protocol.paletteKey,
      icon: protocol.icon,
      keywords: [protocol.id],
      scope: "host",
      when: (host) => !!host && when(host),
      run: (shell, host) => {
        if (host) shell.openTab(host, protocol.id);
      },
    });

    app.registerHostEditorSection({
      id: protocol.id,
      group: "top",
      titleKey: protocol.titleKey,
      icon: protocol.icon,
      order: protocol.order / 5,
      visible: (protocols) => !!protocols[ENABLE_KEY[protocol.id]],
      // Shown in the simple host editor (SDK 2.10.0).
      ...{ simple: true },
      component: withSuspense(SECTIONS[protocol.id]),
    });
  }

  app.registerHostEditorSection({
    id: "remote-desktop-display",
    group: "top",
    titleKey: "settings.host.displayDefaultsTab",
    icon: DeviceDesktopIcon,
    order: 40,
    defaults: "only",
    component: DisplayDefaultsSection,
  });

  if (isElectron()) registerNativeRdp(app);
}

export function activate(app: TermixApp): void {
  setRemoteDesktopApp(app);
  app.onDispose(() => setRemoteDesktopApp(null));
  app.registerSettingsComponent("guacdCheck", GuacdCheck);

  // Guest pages only draw shared sessions.
  app.registerComponent(
    "remote-desktop.shared",
    SharedScreen as unknown as ComponentType<Record<string, unknown>>,
  );
  app.registerSlotContribution("session.remoteDisplay", {
    actionId: "remote-desktop.display",
    titleKey: "hosts.tabRdp",
    kind: "component",
    component: RemoteDisplay as unknown as ComponentType<
      Record<string, unknown>
    >,
  });
  if (app.guest) return;
  app.registerComponent(
    "remote-desktop.screen",
    RemoteScreen as unknown as ComponentType<Record<string, unknown>>,
  );

  app.declareActionSlot({
    id: REMOTE_DESKTOP_TOOLBAR_SLOT,
    accepts: ["button"],
  });
  app.declareActionSlot({
    id: REMOTE_DESKTOP_SIDE_PANEL_SLOT,
    accepts: ["component"],
    fit: "fill",
  });

  // Mints a token for another plugin that draws a host's screen.
  app.registerAction(
    "session.remoteDisplay.token",
    async (hostId: number, origin: unknown, protocol: Protocol) => {
      const response = await getGuacamoleTokenFromHost(
        hostId,
        origin as Parameters<typeof getGuacamoleTokenFromHost>[1],
        protocol,
      );
      // The built-in engine names the session up front; guacd only once
      // it connects, so the presenter waits for it then.
      const connectId = response.termixConnectId;
      if (!response.guacamoleConnectionId && !connectId) return null;
      return {
        token: response.token,
        connectionId: response.guacamoleConnectionId ?? null,
        resolveConnectionId: connectId
          ? () =>
              waitForGuacamoleConnectionId(
                connectId,
                origin as Parameters<typeof getGuacamoleTokenFromHost>[1],
              )
          : undefined,
      };
    },
  );

  app.registerDashboardCard({
    id: "remote-sessions",
    titleKey: "card.title",
    defaultPanel: "side",
    defaultHeight: 220,
    frame: "framed",
    component: RemoteSessionsCard,
  });

  for (const protocol of PROTOCOLS) {
    const moonlight = protocol.id === "moonlight";
    app.registerTab(protocol.id, moonlight ? MoonlightTab : RemoteDesktopTab, {
      icon: protocol.icon,
      titleKey: protocol.titleKey,
      requiresHost: true,
      noHostMessageKey: "remoteDesktop.noHostSelected",
      persistent: true,
      session: true,
      restore: (host) => protocolEnabled(host, protocol.id),
      activityTypes: [protocol.id],
      standalone: moonlight ? MoonlightStandalone : RemoteDesktopStandalone,
      preload: () =>
        moonlight ? import("./MoonlightApp") : import("./GuacamoleApp"),
    });
  }

  // An admin can turn Remote Desktop off; its ways in go with it.
  let disposed = false;
  app.onDispose(() => {
    disposed = true;
  });
  void getGuacdStatus("local", { probe: false })
    .catch(() => null)
    .then((known) => {
      if (disposed || known?.enabled === false) return;
      registerHostSurfaces(app);
    });
}
