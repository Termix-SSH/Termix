import type { ReactNode } from "react";
import { Pane } from "@/components/pane";
import { Switch } from "@/components/switch";

export function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Pane as="section" edge="top" className="flex flex-col gap-3 p-4">
      <div className="flex min-h-control items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-normal font-strong text-fg">{title}</h2>
          {description && (
            <p className="text-small text-fg-dim">{description}</p>
          )}
        </div>
        {action && <div className="flex shrink-0 gap-2">{action}</div>}
      </div>
      {children}
    </Pane>
  );
}

export function SwitchLine({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-control items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col">
        <span className="text-normal text-fg">{label}</span>
        {hint && <span className="text-small text-fg-dim">{hint}</span>}
      </div>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}
