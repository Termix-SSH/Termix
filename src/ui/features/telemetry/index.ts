import type { TermixApp } from "@termix-ssh/plugin-sdk/frontend";
import { StatusSetting } from "./StatusSetting";
import { startTabTracker } from "./tracker";

export function activate(app: TermixApp): void {
  app.registerSettingsComponent("status", StatusSetting);
  if (!app.guest) app.onDispose(startTabTracker(app));
}
