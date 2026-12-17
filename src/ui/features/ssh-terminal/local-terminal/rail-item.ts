import { DeviceDesktopIcon } from "@/components/icons";
import type { RailItemContribution } from "@/app-api";

export const localTerminalRailItem: RailItemContribution = {
  id: "local-terminal",
  icon: DeviceDesktopIcon,
  titleKey: "nav.localTerminal",
  kind: "tab",
  electronOnly: true,
  hideable: true,
  separatorAfter: true,
  // The desktop's own shell stays on the rail instead of All apps.
  simplePreset: true,
};
