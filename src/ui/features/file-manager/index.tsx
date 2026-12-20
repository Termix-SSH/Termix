import { lazyPart } from "@/lib/lazy-part";
import { editHostAction } from "@/components/connection/connection-status";
import { canOpenFiles } from "./host-settings";
import { lazy, Suspense, type ComponentType } from "react";
import {
  ArrowSwitchIcon,
  FileDirectoryIcon,
  FileDirectoryOpenFillIcon,
  SearchIcon,
} from "@/components/icons";
import {
  invokeAction,
  type PluginHostRecord,
  type StandaloneViewProps,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import {
  GRID_SIZE,
  type FileManagerWidgetConfig,
  type WidgetDefinition,
} from "./homepage/homepage.js";
import { setFileManagerApp } from "./api/client";

// Screens load when first drawn.
const FtpHostSection = lazyPart(() =>
  import("./FtpHostSection.tsx").then((m) => m.FtpHostSection),
);
const SmbHostSection = lazyPart(() =>
  import("./RemoteHostSections.tsx").then((m) => m.SmbHostSection),
);
const WebdavHostSection = lazyPart(() =>
  import("./RemoteHostSections.tsx").then((m) => m.WebdavHostSection),
);
const FileManagerWidgetEditForm = lazyPart(() =>
  import("./homepage/FileManagerWidgetEditForm.tsx").then(
    (m) => m.FileManagerWidgetEditForm,
  ),
);

// The file manager and its viewers load only when a files tab opens.
const FileManager = lazy(() =>
  import("./FilesScreen.tsx").then((m) => ({ default: m.FileManager })),
);
const FileManagerApp = lazy(() => import("./FileManagerApp.tsx"));
const SftpTransferTab = lazy(() =>
  import("./SftpTransferTab.tsx").then((m) => ({
    default: m.SftpTransferTab,
  })),
);
const FileManagerWidget = lazy(() =>
  import("./homepage/FileManagerWidget.tsx").then((m) => ({
    default: m.FileManagerWidget,
  })),
);

const FileEditorTab = lazy(() => import("./FileEditorTab"));

function FilesTab({ tab, host, sshHost, isVisible, shell }: TabProps) {
  const data = tab.data as
    { initialFilePath?: string; initialPath?: string } | undefined;
  return (
    <Suspense fallback={null}>
      <FileManager
        initialHost={sshHost as never}
        initialFilePath={data?.initialFilePath}
        initialPath={data?.initialPath}
        isVisible={isVisible}
        onOpenFileTab={
          host
            ? (file) =>
                shell.openTab(host, "file-editor", {
                  label: file.name,
                  data: { path: file.path },
                })
            : undefined
        }
        onOpenTerminalTab={
          host
            ? (path) => void invokeAction("terminal.open", host, { path })
            : undefined
        }
        onEditHost={editHostAction(shell, host?.id)}
      />
    </Suspense>
  );
}

function FilesStandalone({ hostId, params }: StandaloneViewProps) {
  return (
    <Suspense fallback={null}>
      <FileManagerApp
        hostId={hostId}
        initialPath={params.get("path") ?? undefined}
      />
    </Suspense>
  );
}

function SftpTab() {
  return (
    <Suspense fallback={null}>
      <SftpTransferTab />
    </Suspense>
  );
}

function FileManagerWidgetView(props: Parameters<typeof FileManagerWidget>[0]) {
  return (
    <Suspense fallback={null}>
      <FileManagerWidget {...props} />
    </Suspense>
  );
}

function openHostAction(
  app: TermixApp,
  host: PluginHostRecord | null,
  path: string | undefined,
): void {
  if (!host) return;
  app.tabs.openTab(host, "files", { data: { initialPath: path } });
}

function openEditorAction(
  app: TermixApp,
  host: PluginHostRecord | null,
  filePath: string,
): void {
  if (!host) return;
  app.tabs.openTab(host, "files", { data: { initialFilePath: filePath } });
}

export function activate(app: TermixApp): void {
  setFileManagerApp(app);
  app.onDispose(() => setFileManagerApp(null));
  app.registerTab("files", FilesTab as unknown as ComponentType<TabProps>, {
    icon: SearchIcon,
    titleKey: "nav.files",
    requiresHost: true,
    noHostMessageKey: "fileManager.noHostSelected",
    persistent: true,
    standalone: FilesStandalone,
    // The pre-conversion `?view=file-manager` link keeps resolving.
    standaloneViews: ["file-manager"],
    // The activity log still records "file_manager" (matching the backend's
    // stored string), so recent-activity entries resolve to this tab.
    activityTypes: ["file_manager"],
  });

  app.registerTab(
    "file-editor",
    (props) => (
      <Suspense fallback={null}>
        <FileEditorTab {...props} />
      </Suspense>
    ),
    {
      icon: SearchIcon,
      titleKey: "fileManager.editor",
      requiresHost: true,
      inLayouts: false,
      persistent: false,
    },
  );

  app.registerTab("sftp", SftpTab as unknown as ComponentType<TabProps>, {
    icon: ArrowSwitchIcon,
    titleKey: "nav.sftp",
    hostless: true,
    inLayouts: false,
  });

  app.registerRailItem({
    id: "sftp",
    icon: ArrowSwitchIcon,
    titleKey: "nav.sftp",
    kind: "tab",
    after: "quick-connect",
    permission: "use",
  });

  app.registerHostAction({
    id: "files",
    titleKey: "nav.files",
    icon: SearchIcon,
    kind: "open",
    order: 20,
    tabType: "files",
    copyUrlView: "file-manager",
    quickConnect: true,
    when: (host) => canOpenFiles(host),
  });

  app.registerPaletteEntry({
    id: "files.open",
    titleKey: "nav.openFileManager",
    icon: SearchIcon,
    keywords: ["files", "sftp", "browse", "upload", "download"],
    scope: "host",
    when: (host) => canOpenFiles(host),
    run: (shell, host) => {
      if (host) shell.openTab(host, "files");
    },
  });

  app.registerHostProtocol({
    id: "ftp",
    settingKey: "enableFtp",
    portKey: "ftpPort",
    defaultPort: 21,
    titleKey: "ftp.title",
    descriptionKey: "ftp.description",
    connectionOriginNoteKey: "ftp.originNote",
    icon: FileDirectoryIcon,
    order: 70,
    quickConnect: {
      fields: [
        {
          key: "secure",
          labelKey: "ftp.security",
          kind: "select",
          defaultValue: "none",
          options: [
            { value: "none", labelKey: "ftp.securityNone" },
            { value: "explicit", labelKey: "ftp.securityExplicit" },
            { value: "implicit", labelKey: "ftp.securityImplicit" },
          ],
        },
        {
          key: "allowSelfSigned",
          labelKey: "ftp.allowSelfSigned",
          kind: "switch",
        },
      ],
    },
  });

  app.registerHostEditorSection({
    id: "ftp",
    group: "top",
    titleKey: "ftp.title",
    icon: FileDirectoryIcon,
    order: 14,
    visible: (protocols) => !!protocols.enableFtp,
    // Shown in the simple host editor (SDK 2.10.0).
    ...{ simple: true },
    component: FtpHostSection,
  });

  app.registerHostProtocol({
    id: "webdav",
    settingKey: "enableWebdav",
    portKey: "webdavPort",
    defaultPort: 443,
    titleKey: "webdav.title",
    descriptionKey: "webdav.description",
    connectionOriginNoteKey: "webdav.originNote",
    icon: FileDirectoryIcon,
    order: 71,
    quickConnect: {
      fields: [
        {
          key: "https",
          labelKey: "webdav.https",
          hintKey: "webdav.httpsDesc",
          kind: "switch",
          defaultValue: "true",
        },
        { key: "path", labelKey: "webdav.path", hintKey: "webdav.pathHint" },
        {
          key: "allowSelfSigned",
          labelKey: "ftp.allowSelfSigned",
          kind: "switch",
        },
      ],
    },
  });

  app.registerHostEditorSection({
    id: "webdav",
    group: "top",
    titleKey: "webdav.title",
    icon: FileDirectoryIcon,
    order: 15,
    visible: (protocols) => !!protocols.enableWebdav,
    ...{ simple: true },
    component: WebdavHostSection,
  });

  app.registerHostProtocol({
    id: "smb",
    settingKey: "enableSmb",
    portKey: "smbPort",
    defaultPort: 445,
    titleKey: "smb.title",
    descriptionKey: "smb.description",
    connectionOriginNoteKey: "smb.originNote",
    icon: FileDirectoryIcon,
    order: 72,
    quickConnect: {
      showDomain: true,
      fields: [{ key: "share", labelKey: "smb.share", required: true }],
    },
  });

  app.registerHostEditorSection({
    id: "smb",
    group: "top",
    titleKey: "smb.title",
    icon: FileDirectoryIcon,
    order: 16,
    visible: (protocols) => !!protocols.enableSmb,
    ...{ simple: true },
    component: SmbHostSection,
  });

  // The Homepage plugin reads this extension.
  const homepageWidgets = "homepage.widgets";
  app.registerExtension(homepageWidgets, {
    id: "file_manager_widget",
    name: "File Manager",
    description: "Embedded SFTP file manager for a configured host",
    category: "system",
    icon: <SearchIcon size={16} />,
    defaultConfig: { hostId: 0 },
    defaultSize: { w: GRID_SIZE * 20, h: GRID_SIZE * 14 },
    minSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
    components: {
      view: FileManagerWidgetView,
      editForm: FileManagerWidgetEditForm,
    },
  } satisfies WidgetDefinition<FileManagerWidgetConfig>);

  const openHost = ((host: PluginHostRecord | null, path?: string) =>
    openHostAction(app, host, path)) as never;
  app.registerAction("files.openHost", openHost);
  // "Open File Manager" in the tab bar's menu, for a terminal tab. The
  // terminal answers with its working directory and opens the files tab.
  app.registerAction("file-manager.openFromTab", ((handle: unknown) =>
    (
      handle as { openFileManager?: () => void } | null
    )?.openFileManager?.()) as never);
  app.registerSlotContribution("tab.menu", {
    actionId: "file-manager.openFromTab",
    titleKey: "nav.openFileManager",
    icon: FileDirectoryOpenFillIcon,
    kind: "button",
    when: (context) =>
      typeof (context.handle as { openFileManager?: unknown } | null)
        ?.openFileManager === "function",
  });
  app.registerAction("files.openEditor", ((
    host: PluginHostRecord | null,
    filePath: string,
  ) => openEditorAction(app, host, filePath)) as never);
}
