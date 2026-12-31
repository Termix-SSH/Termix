import type { TermixApp } from "@/app-api";
import { ZapIcon } from "@/components/icons";
import { canWake, setWakeApp, wakeHost } from "./wake";

export function activate(app: TermixApp): void {
  setWakeApp(app);
  app.onDispose(() => setWakeApp(null));
  void app.hasPermission("send").then((has) => setWakeApp(app, has));

  app.registerHostContextMenuItem({
    id: "wake-on-lan.wake",
    titleKey: "wake",
    icon: ZapIcon,
    when: (host) => canWake(host),
    run: (host) => void wakeHost(host),
  });
}
