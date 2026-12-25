import type { ReactNode } from "react";
import { ButtonGroup } from "@/components/button";
import { cn } from "@/lib/utils";

interface TabStripItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Small count after the label. */
  count?: number;
}

/**
 * View tabs as the shared button group. It scrolls sideways when it does
 * not fit.
 */
export function TabStrip({
  tabs,
  activeTab,
  onTabChange,
  className,
  label,
}: {
  tabs: TabStripItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  className?: string;
  label?: string;
}) {
  return (
    <div
      data-slot="tab-strip"
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <ButtonGroup
        tabs
        value={activeTab}
        onChange={onTabChange}
        label={label}
        className="min-w-0"
        items={tabs.map((tab) => ({
          value: tab.id,
          label: tab.label,
          icon: tab.icon,
          count: tab.count,
        }))}
      />
    </div>
  );
}
