import { createListeners } from "@/lib/listeners";
import { lazyPart } from "@/lib/lazy-part";
import { useEffect, useState, type ComponentType } from "react";
import { CloudIcon, DownloadIcon, UploadIcon } from "@/components/icons";
import { notifyHostsChanged, type TermixApp } from "@/app-api";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import type { SSHHostWithStatus } from "@/api/types";

// Screens load when first drawn.
const AppImportView = lazyPart(() =>
  import("./AppImportView").then((m) => m.AppImportView),
);
const BackupView = lazyPart(() =>
  import("./BackupView").then((m) => m.BackupView),
);
const ExportDialog = lazyPart(() =>
  import("./ExportDialog").then((m) => m.ExportDialog),
);
const FileImportView = lazyPart(() =>
  import("./FileImportView").then((m) => m.FileImportView),
);

type View =
  | { type: "json" }
  | { type: "app" }
  | { type: "export"; hostIds: string[] }
  | { type: "backup" };

export function activate(app: TermixApp): void {
  // Actions and the overlay both run in the plugin's background frame, so
  // the menu reaches the views through this.
  let current: View | null = null;
  const listeners = createListeners<[View | null]>();
  const show = (view: View | null) => {
    current = view;
    listeners.emit(view);
    // The views open inside the All hosts tab, so bring it up.
    if (view) app.tabs.openSingletonTab("hosts");
  };

  function ImportExportViews() {
    const [view, setView] = useState<View | null>(current);
    const [hosts, setHosts] = useState<SSHHostWithStatus[]>([]);

    useEffect(() => listeners.subscribe(setView), []);

    useEffect(() => {
      if (view?.type !== "export") return;
      let live = true;
      void getSSHHosts().then((list) => {
        if (live) setHosts(list);
      });
      return () => {
        live = false;
      };
    }, [view]);

    if (!view) return null;
    return <OverlayView view={view} hosts={hosts} />;
  }

  function OverlayView({
    view,
    hosts,
  }: {
    view: View;
    hosts: SSHHostWithStatus[];
  }) {
    const close = () => show(null);
    const changed = () => notifyHostsChanged();

    switch (view.type) {
      case "json":
        return (
          <FileImportView api={app.api} onClose={close} onImported={changed} />
        );
      case "app":
        return (
          <AppImportView api={app.api} onClose={close} onImported={changed} />
        );
      case "backup":
        return (
          <BackupView api={app.api} onClose={close} onRestored={changed} />
        );
      case "export":
        return (
          <ExportDialog
            open
            onClose={close}
            hosts={hosts}
            preselectedHostIds={new Set(view.hostIds)}
            api={app.api}
          />
        );
    }
  }

  app.registerSlotContribution("hosts.view", {
    actionId: "import-export.overlay",
    titleKey: "hosts.importExportBtn",
    kind: "component",
    component: ImportExportViews as ComponentType<Record<string, unknown>>,
  });

  // Actions carry the permission, so the menu hides everything from users
  // who may not use the plugin.
  const gate = { permission: "use" };
  const items: Array<{
    id: string;
    titleKey: string;
    icon: typeof UploadIcon;
    view: () => View;
  }> = [
    {
      id: "import-export.importJson",
      titleKey: "hosts.importTermix",
      icon: UploadIcon,
      view: () => ({ type: "json" }),
    },
    {
      id: "import-export.importApp",
      titleKey: "appImport.menuItem",
      icon: UploadIcon,
      view: () => ({ type: "app" }),
    },
    {
      id: "import-export.export",
      titleKey: "hosts.export.menuItem",
      icon: DownloadIcon,
      view: () => ({ type: "export", hostIds: [] }),
    },
    {
      id: "import-export.backup",
      titleKey: "backup.menuItem",
      icon: CloudIcon,
      view: () => ({ type: "backup" }),
    },
  ];
  items.forEach((item, index) => {
    app.registerAction(item.id, () => show(item.view()), gate);
    app.registerSlotContribution("hosts.importMenu", {
      actionId: item.id,
      titleKey: item.titleKey,
      icon: item.icon as never,
      kind: "button",
      order: index,
    });
  });

  let allowed = false;
  void app.hasPermission("use").then((may) => {
    allowed = may;
  });
  app.registerPaletteEntry({
    id: "import-export.import",
    titleKey: "appImport.paletteTitle",
    icon: UploadIcon as never,
    scope: "global",
    keywords: [
      "import hosts",
      "migrate",
      "ssh config",
      "csv",
      "termius",
      "mobaxterm",
      "putty",
      "royal ts",
      "mremoteng",
      "securecrt",
      "remote desktop manager",
      "remmina",
      "tabby",
      "asbru",
      "guacamole",
      "nexterm",
      "xpipe",
      "active directory",
    ],
    when: () => allowed,
    run: () => show({ type: "app" }),
  });

  app.registerAction(
    "import-export.exportSelected",
    (hostIds: string[]) => {
      show({
        type: "export",
        hostIds: Array.isArray(hostIds) ? hostIds.map(String) : [],
      });
    },
    gate,
  );
  app.registerSlotContribution("hosts.selectionActions", {
    actionId: "import-export.exportSelected",
    titleKey: "hosts.export.bulkButton",
    icon: DownloadIcon as never,
  });
}
