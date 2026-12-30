import type { TabProps } from "@/app-api";
import { useShell } from "@/shell/controller/shell-context";
import { SettingsPage } from "@/settings/SettingsPage";

/** The Settings tab. Which page opens comes from the tab's data. */
export function SettingsTabType({ tab }: TabProps) {
  const settings = useShell((shell) => shell.settings);
  const data = tab.data;
  return (
    <SettingsPage
      {...settings}
      section={typeof data?.section === "string" ? data.section : undefined}
      sectionAt={
        typeof data?.revealAt === "number" || typeof data?.revealAt === "string"
          ? data.revealAt
          : undefined
      }
      reveal={
        typeof data?.reveal === "string"
          ? `${data.reveal}@${String(data.revealAt ?? "")}`
          : undefined
      }
    />
  );
}
