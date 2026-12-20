import type { TabProps } from "@/app-api";
import { useEffect } from "react";

/** A Manage tab saved before it was split up: opens All hosts instead. */
export function RetiredManageTab({ tab, shell }: TabProps) {
  useEffect(() => {
    shell.openSingletonTab("hosts");
    shell.closeTab(tab.id);
  }, [shell, tab.id]);
  return null;
}
