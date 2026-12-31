import { toast } from "sonner";
import type { PluginHostRecord, ShellApi, TermixApp } from "@/app-api";
import {
  DeviceDesktopIcon,
  PlayIcon,
  ServerIcon,
  StopIcon,
  TerminalIcon,
  UploadIcon,
} from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import {
  errorText,
  guestOf,
  isProxmoxHost,
  nodeOf,
  runPower,
  setProxmoxApp,
  type PowerAction,
} from "./api";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { askPower } from "./ask-power";
import { importGuests } from "./import";

const GuestsTab = lazyPart(() =>
  import("./GuestsTab").then((m) => m.GuestsTab),
);
const GuestTerminalTab = lazyPart(() =>
  import("./ConsoleTab").then((m) => m.GuestTerminalTab),
);
const GuestScreenTab = lazyPart(() =>
  import("./ConsoleTab").then((m) => m.GuestScreenTab),
);

export function activate(app: TermixApp): void {
  setProxmoxApp(app);
  app.onDispose(() => setProxmoxApp(null));

  // Host actions filter synchronously, so the permission is read once here.
  let allowed = false;
  void app.hasPermission("guests").then((has) => {
    allowed = has;
  });

  app.registerTab("proxmox", GuestsTab, {
    icon: ServerIcon,
    titleKey: "guests.title",
    requiresHost: true,
    noHostMessageKey: "noHost",
    persistent: true,
    restore: isProxmoxHost,
    preload: () => import("./GuestsTab"),
  });
  const console = {
    titleKey: "console",
    requiresHost: true,
    noHostMessageKey: "noHost",
    session: true,
    multiInstance: true,
    // A saved tab would log in on a guest by itself.
    persistent: false,
    inLayouts: false,
  };
  app.registerTab("proxmox-console", GuestTerminalTab, {
    ...console,
    icon: TerminalIcon,
    ownBackground: true,
    commandTarget: true,
  });
  app.registerTab("proxmox-screen", GuestScreenTab, {
    ...console,
    icon: DeviceDesktopIcon,
  });

  app.registerHostAction({
    id: "proxmox",
    titleKey: "guests.title",
    icon: ServerIcon,
    kind: "open",
    order: 35,
    tabType: "proxmox",
    when: (host) => allowed && isProxmoxHost(host),
  });

  const power = async (
    host: PluginHostRecord,
    action: PowerAction,
    shell: ShellApi,
  ) => {
    const guest = guestOf(host);
    if (!guest) return;
    const ask = shell.confirm ?? app.confirm;
    const target = { name: host.name, hostId: host.id };
    if (!(await askPower(ask, app.t, target, action))) return;
    try {
      const node = nodeOf(
        guest,
        (await app.listHosts()).filter((node) => shareAllows(node, "edit")),
      );
      if (!node) {
        toast.error(app.t("errors.noHost"));
        return;
      }
      await runPower(Number(node.id), guest.vmid, action);
    } catch (error) {
      toast.error(errorText(error));
    }
  };
  for (const [action, icon] of [
    ["start", PlayIcon],
    ["stop", StopIcon],
  ] as const) {
    app.registerHostContextMenuItem({
      id: `proxmox.${action}`,
      titleKey: `hostMenu.${action}`,
      icon,
      when: (host) => allowed && guestOf(host) !== null,
      run: (host, shell) => void power(host, action, shell),
    });
  }

  app.registerAction(
    "proxmox.import",
    () => importGuests(app.tabs.openSingletonTab),
    { permission: "guests" },
  );
  app.registerSlotContribution("hosts.importMenu", {
    actionId: "proxmox.import",
    titleKey: "import.menuItem",
    icon: UploadIcon as never,
    kind: "button",
    // After the file imports, before export.
    order: 3.5,
  });
}
