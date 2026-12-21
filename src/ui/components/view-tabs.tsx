import { ButtonGroup } from "@/components/button";

export interface ViewTab<T extends string> {
  id: T;
  label: string;
  /** Small count after the label. */
  count?: number;
}

/**
 * A small row of views inside one tool, like Containers | Stacks | Images.
 * It is the shared button group, so every view switch looks the same.
 */
export function ViewTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: ViewTab<NoInfer<T>>[];
  value: T;
  onChange: (id: NoInfer<T>) => void;
  label: string;
  className?: string;
}) {
  return (
    <ButtonGroup
      tabs
      value={value}
      onChange={onChange}
      label={label}
      className={className}
      items={tabs.map((tab) => ({
        value: tab.id,
        label: tab.label,
        count: tab.count,
      }))}
    />
  );
}
