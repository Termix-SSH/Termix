import { Laptop } from "lucide-react";
import type { RailItemContribution } from "@termix-ssh/plugin-sdk/frontend";

export const localTerminalRailItem: RailItemContribution = {
  id: "local-terminal",
  icon: Laptop,
  titleKey: "nav.localTerminal",
  kind: "tab",
  electronOnly: true,
  hideable: true,
  separatorAfter: true,
  // The desktop's own shell stays on the rail instead of All apps.
  simplePreset: true,
};
