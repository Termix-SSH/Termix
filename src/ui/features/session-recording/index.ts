import type { TermixApp } from "@/app-api";
import { DeviceCameraVideoIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";

const RecordingsTab = lazyPart(() =>
  import("./RecordingsTab").then((m) => m.RecordingsTab),
);

/** The old plugin's name, which links and alerts still use. */
export const RECORDINGS_TAB = "session-logs";

// The settings are manifest settings, and each session shows its own mark.
export function activate(app: TermixApp): void {
  app.registerTab(RECORDINGS_TAB, RecordingsTab, {
    icon: DeviceCameraVideoIcon,
    titleKey: "list.title",
    persistent: true,
    hostless: true,
    singleton: true,
    appViews: [RECORDINGS_TAB],
  });
  app.registerRailItem({
    id: RECORDINGS_TAB,
    icon: DeviceCameraVideoIcon,
    titleKey: "list.title",
    kind: "tab",
    group: "tools",
    after: "tunnel",
    permission: "view",
  });

  let maySee = false;
  void app
    .hasPermission("view")
    .then((may) => {
      maySee = may;
    })
    .catch(() => {});
  app.registerHostAction({
    id: RECORDINGS_TAB,
    titleKey: "list.title",
    icon: DeviceCameraVideoIcon,
    kind: "open",
    order: 90,
    tray: false,
    when: () => maySee,
    run: (host, shell) =>
      shell.openSingletonTab(RECORDINGS_TAB, {
        data: { host: { id: Number(host.id), name: host.name } },
      }),
  });
}
