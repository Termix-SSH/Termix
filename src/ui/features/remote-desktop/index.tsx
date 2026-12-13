import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type Ref,
} from "react";
import {
  Gamepad2,
  Info,
  MessagesSquare,
  Monitor,
  MonitorUp,
  MousePointerClick,
  Radio,
  ScreenShare,
  Server,
} from "lucide-react";
import {
  invokeAction,
  useTranslation,
  type HostEditorSectionProps,
  type PluginHostRecord,
  type StandaloneViewProps,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import { HostFeatureFields } from "@/settings/HostPluginSections";
import { SectionCard } from "@/components/section-card";
import { isElectron } from "@/lib/electron";
import { toast } from "sonner";
import type { GuacamoleAppHandle } from "./GuacamoleApp";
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
  retiredProtocolEnabled,
  type Protocol,
  rdpDomain,
  type RemoteHostLogin,
  type RetiredProtocol,
} from "./host-remote";
import { remoteDesktopForm } from "./remote-form";
import { GuacdSetupStep } from "./GuacdSetupStep";
import { RemoteSessionsCard } from "./RemoteSessionsCard";

// The session view, the display and the editor tabs load only when used.
const GuacamoleApp = lazy(() => import("./GuacamoleApp"));
const GuacamoleDisplay = lazy(() =>
  import("./GuacamoleDisplay").then((m) => ({ default: m.GuacamoleDisplay })),
);
const HostEditorRdpTab = lazy(() =>
  import("./HostEditorGuacamoleTabs").then((m) => ({
    default: m.HostEditorRdpTab,
  })),
);
const HostEditorVncTab = lazy(() =>
  import("./HostEditorGuacamoleTabs").then((m) => ({
    default: m.HostEditorVncTab,
  })),
);
const HostEditorTelnetTab = lazy(() =>
  import("./HostEditorGuacamoleTabs").then((m) => ({
    default: m.HostEditorTelnetTab,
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
  quickConnect?: { showDomain?: boolean };
}[] = [
  {
    id: "rdp",
    titleKey: "hosts.tabRdp",
    descriptionKey: "hosts.remoteDesktop",
    paletteKey: "palette.connectRdp",
    icon: Monitor,
    priority: 50,
    order: 100,
    quickConnect: { showDomain: true },
  },
  {
    id: "vnc",
    titleKey: "hosts.tabVnc",
    descriptionKey: "hosts.virtualNetwork",
    paletteKey: "palette.connectVnc",
    icon: MousePointerClick,
    priority: 40,
    order: 110,
    quickConnect: {},
  },
  {
    id: "ard",
    titleKey: "hosts.tabArd",
    descriptionKey: "hosts.appleScreenSharing",
    paletteKey: "palette.connectArd",
    icon: ScreenShare,
    priority: 35,
    order: 115,
    quickConnect: {},
  },
  {
    id: "telnet",
    titleKey: "hosts.tabTelnet",
    descriptionKey: "hosts.unencryptedShell",
    paletteKey: "palette.connectTelnet",
    icon: MessagesSquare,
    priority: 30,
    order: 120,
  },
];

/** Protocols Termix dropped. Old hosts keep their data and open to a message. */
const RETIRED: {
  id: RetiredProtocol;
  titleKey: string;
  icon: ComponentType<{ className?: string }>;
  order: number;
}[] = [
  { id: "rustdesk", titleKey: "hosts.tabRustdesk", icon: Radio, order: 117 },
  {
    id: "moonlight",
    titleKey: "hosts.tabMoonlight",
    icon: Gamepad2,
    order: 118,
  },
];

function RetiredProtocolNotice() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full w-full items-center justify-center bg-background p-6 text-center text-sm text-muted-foreground">
      {t("remoteDesktop.retiredProtocol")}
    </div>
  );
}

function RemoteDesktopTab({ tab, host, isVisible, handleRef }: TabProps) {
  const record: RemoteHostLogin | undefined = host;
  return (
    <Suspense fallback={null}>
      <GuacamoleApp
        ref={handleRef as Ref<GuacamoleAppHandle>}
        hostId={String(host?.id ?? "")}
        tabId={tab.id}
        protocol={tab.type as Protocol}
        isVisible={isVisible}
        quickConnectHost={
          record && isQuickConnectHost(record)
            ? quickConnectGuacHost(record)
            : undefined
        }
      />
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

/** What collab rooms and shared-session links draw a stream with. */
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
    <SectionCard
      title={t("hosts.remoteDesktopNotes")}
      icon={<Info className="size-3.5" />}
    >
      <div className="flex flex-col gap-2 py-3 text-xs text-muted-foreground">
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

function RdpSection(props: HostEditorSectionProps) {
  const { form, setField, setGuacField } = remoteDesktopForm(props);
  const macAddress = useWakeOnLanMac(props.host?.id);
  return (
    <>
      <HostEditorRdpTab
        advanced={isAdvanced(props)}
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        host={{ macAddress }}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      <SectionNotes />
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
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        host={{ macAddress }}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      <SectionNotes />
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
        variant="ard"
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        host={{ macAddress }}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      <SectionNotes />
    </>
  );
}

function TelnetSection(props: HostEditorSectionProps) {
  const { form, setField, setGuacField } = remoteDesktopForm(props);
  return (
    <>
      <HostEditorTelnetTab
        advanced={isAdvanced(props)}
        form={form}
        setField={setField}
        setGuacField={setGuacField}
        hostId={props.host?.id}
        credentials={props.credentials as never}
      />
      {isAdvanced(props) && <HostToolbarCard form={form} setField={setField} />}
      <SectionNotes />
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
      <SectionCard
        title={t("settings.host.displayGroup")}
        icon={<Monitor className="size-3.5" />}
      >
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
      icon: MonitorUp,
      kind: "open",
      order: 105,
      when: (host) => protocolEnabled(host, "rdp"),
      run: (host) => {
        const record: RemoteHostLogin = host;
        void openNativeRdp({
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
      connectionOriginNoteKey: "hosts.connectionOriginGuacamoleNote",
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

  // Old hosts still list their dropped protocol and open to a plain message.
  for (const protocol of RETIRED) {
    app.registerHostAction({
      id: protocol.id,
      titleKey: protocol.titleKey,
      icon: protocol.icon,
      kind: "connect",
      priority: 1,
      order: protocol.order,
      tabType: protocol.id,
      when: (host) => retiredProtocolEnabled(host, protocol.id),
    });
  }

  app.registerHostEditorSection({
    id: "remote-desktop-display",
    group: "top",
    titleKey: "settings.host.displayDefaultsTab",
    icon: Monitor,
    order: 40,
    defaults: "only",
    component: DisplayDefaultsSection,
  });

  if (isElectron()) registerNativeRdp(app);
}

export function activate(app: TermixApp): void {
  setRemoteDesktopApp(app);
  app.onDispose(() => setRemoteDesktopApp(null));

  // Guest pages only draw shared streams.
  app.registerSlotContribution("session.remoteDisplay", {
    actionId: "remote-desktop.display",
    titleKey: "hosts.tabRdp",
    kind: "component",
    component: RemoteDisplay as unknown as ComponentType<
      Record<string, unknown>
    >,
  });
  if (app.guest) return;

  // The share button lives here, contributed by session sharing.
  app.declareActionSlot({
    id: REMOTE_DESKTOP_TOOLBAR_SLOT,
    accepts: ["button"],
  });
  app.declareActionSlot({
    id: REMOTE_DESKTOP_SIDE_PANEL_SLOT,
    accepts: ["component"],
    fit: "fill",
  });

  // Mints a token for presenting a host in a collab room.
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
    app.registerTab(protocol.id, RemoteDesktopTab, {
      icon: protocol.icon,
      titleKey: protocol.titleKey,
      requiresHost: true,
      noHostMessageKey: "remoteDesktop.noHostSelected",
      persistent: true,
      session: true,
      restore: (host) => protocolEnabled(host, protocol.id),
      activityTypes: [protocol.id],
      standalone: RemoteDesktopStandalone,
      preload: () => import("./GuacamoleApp"),
    });
  }

  // Saved tabs and links for dropped protocols still open, to a message.
  for (const protocol of RETIRED) {
    app.registerTab(protocol.id, RetiredProtocolNotice, {
      icon: protocol.icon,
      titleKey: protocol.titleKey,
      requiresHost: true,
      noHostMessageKey: "remoteDesktop.noHostSelected",
      persistent: true,
      restore: (host) => retiredProtocolEnabled(host, protocol.id),
      standalone: RetiredProtocolNotice,
    });
  }

  // An admin can turn Remote Desktop off; its ways in go with it.
  let disposed = false;
  app.onDispose(() => {
    disposed = true;
  });
  const status = () =>
    getGuacdStatus("local", { probe: false }).catch(() => null);
  void (async () => {
    let known = await status();
    if (disposed || known?.enabled === false) return;
    registerHostSurfaces(app);
    // Right after the plugin is turned on its backend can still be starting,
    // so ask again before assuming an external guacd.
    for (const wait of [1000, 2000, 4000, 8000]) {
      if (known || disposed) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
      known = await status();
    }
    // Only an external guacd needs setting up.
    if (disposed || known?.enabled === false || known?.engine === "builtin") {
      return;
    }
    app.registerOnboardingStep({
      id: "guacd",
      titleKey: "onboarding.guacdTitle",
      icon: Server,
      component: GuacdSetupStep,
      audience: "admin",
      section: "setup",
    });
  })();
}
