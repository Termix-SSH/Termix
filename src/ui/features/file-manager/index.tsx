import { registerRemoteProtocols } from "./remote-protocols";
import { lazyPart } from "@/lib/lazy-part";
import { editHostAction } from "@/components/connection/connection-status";
import { canOpenFiles } from "./host-settings";
import { lazy, Suspense, type ComponentType } from "react";
import {
  ArrowSwitchIcon,
  FileDirectoryIcon,
  FileDirectoryOpenFillIcon,
} from "@/components/icons";
import {
  invokeAction,
  type PluginHostRecord,
  type StandaloneViewProps,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import { type FileManagerWidgetConfig } from "./homepage/homepage.js";
import { setFileManagerApp } from "./api/client";
import { GRID_SIZE, type WidgetDefinition } from "@/registry/homepage-widget";

// Screens load when first drawn.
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
const ContainerFiles = lazy(() =>
  import("./ContainerFiles.tsx").then((m) => ({ default: m.ContainerFiles })),
);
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
        tabId={tab.id}
        onOpenTerminalTab={
          host
            ? (path) => void invokeAction("terminal.open", host, { path })
            : undefined
        }
        onEditHost={editHostAction(shell, host)}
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

function ContainerFilesView(props: Record<string, unknown>) {
  return (
    <Suspense fallback={null}>
      <ContainerFiles
        {...(props as unknown as Parameters<typeof ContainerFiles>[0])}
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
  // The Docker pages browse containers and volumes with the Files screen.
  app.registerComponent("file-manager.container-files", ContainerFilesView);
  app.registerTab("files", FilesTab as unknown as ComponentType<TabProps>, {
    icon: FileDirectoryIcon,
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
    icon: FileDirectoryIcon,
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
    icon: FileDirectoryIcon,
    keywords: ["files", "sftp", "browse", "upload", "download"],
    scope: "host",
    when: (host) => canOpenFiles(host),
    run: (shell, host) => {
      if (host) shell.openTab(host, "files");
    },
  });

  registerRemoteProtocols(app);

  // The Homepage plugin reads this extension.
  const homepageWidgets = "homepage.widgets";
  app.registerExtension(homepageWidgets, {
    id: "file_manager_widget",
    name: "File Manager",
    description: "Embedded SFTP file manager for a configured host",
    category: "system",
    icon: <FileDirectoryIcon size={16} />,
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
  // In the menus of a terminal: a files tab in the folder its shell is in,
  // also while another files tab is open.
  app.registerAction("file-manager.openFromTab", ((handle: unknown) =>
    (
      handle as { openFileManager?: () => void } | null
    )?.openFileManager?.()) as never);
  app.registerSlotContribution("tab.menu", {
    actionId: "file-manager.openFromTab",
    titleKey: "nav.openFolder",
    icon: FileDirectoryOpenFillIcon,
    kind: "button",
    when: (context) =>
      canOpenFiles((context.tab as { host?: object } | undefined)?.host) &&
      typeof (context.handle as { openFileManager?: unknown } | null)
        ?.openFileManager === "function",
  });
  app.registerAction("files.openEditor", ((
    host: PluginHostRecord | null,
    filePath: string,
  ) => openEditorAction(app, host, filePath)) as never);
}
