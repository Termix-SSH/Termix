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
  isActive,
  trailing,
  className,
  label,
}: {
  tabs: TabStripItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  isActive?: (id: string) => boolean;
  /** Kept for old callers; there is one look now. */
  variant?: "primary" | "secondary";
  /** Sits after the tabs. */
  trailing?: ReactNode;
  className?: string;
  label?: string;
}) {
  const value = isActive
    ? (tabs.find((tab) => isActive(tab.id))?.id ?? "")
    : activeTab;
  return (
    <div
      data-slot="tab-strip"
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <ButtonGroup
        tabs
        value={value}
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
      {trailing && (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {trailing}
        </div>
      )}
    </div>
  );
}
