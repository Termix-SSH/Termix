import type React from "react";
import { FakeSwitch } from "@/components/section-card";
import { ChevronDown } from "lucide-react";
import { useSettingsEmbedded } from "../settings/settings-embed";

export function AdminToggle({
  on,
  onToggle,
  disabled = false,
  label,
}: {
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  /** Only needed outside a SettingRow. */
  label?: string;
}) {
  return (
    <FakeSwitch
      checked={on}
      onChange={onToggle}
      disabled={disabled}
      aria-label={label}
    />
  );
}

export function AccordionSection({
  label,
  icon,
  open,
  onToggle,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const embedded = useSettingsEmbedded();
  if (embedded) {
    if (!open) return null;
    return (
      <div
        data-tile-card=""
        className="flex flex-col border border-border px-3 pb-3"
      >
        {children}
      </div>
    );
  }
  return (
    <div
      data-tile-card=""
      className="border border-border overflow-hidden shrink-0"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex items-center gap-2 w-full px-3 py-2.5 text-left hover:bg-muted/40 transition-colors"
      >
        <span className="text-muted-foreground shrink-0">{icon}</span>
        <span className="text-xs font-bold uppercase tracking-widest text-foreground flex-1">
          {label}
        </span>
        <ChevronDown
          className={`size-3.5 text-muted-foreground shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="border-t border-border px-3 pb-3">{children}</div>
      )}
    </div>
  );
}
