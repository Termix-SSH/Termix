import { useTabs } from "@/app-api";

/** Opens Settings on one page. A feature's own page is `plugin:<id>`. */
export function useOpenSettingsPage() {
  const tabs = useTabs();
  return (section: string) =>
    tabs.openSingletonTab("settings", { data: { section } });
}
