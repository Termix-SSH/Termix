import { ChevronDownIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import type { Entry } from "./toolbar-entries.ts";

/** One entry in a menu. */
export function MenuEntry({ entry, phone }: { entry: Entry; phone: boolean }) {
  const children = entry.children?.map((child) => (
    <MenuEntry key={child.key} entry={child} phone={phone} />
  ));
  if (entry.children && phone) {
    // The menu fills a phone, so a submenu would open off the screen.
    return (
      <>
        <DropdownMenuLabel>{entry.label}</DropdownMenuLabel>
        {children}
      </>
    );
  }
  if (entry.children) {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          {entry.icon && <entry.icon />}
          {entry.label}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>{children}</DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }
  if (entry.checked !== undefined) {
    return (
      <DropdownMenuCheckboxItem
        checked={entry.checked}
        onSelect={(event) => {
          if (!entry.choice) event.preventDefault();
          entry.run?.();
        }}
      >
        {entry.label}
      </DropdownMenuCheckboxItem>
    );
  }
  return (
    <DropdownMenuItem onSelect={() => entry.run?.()}>
      {entry.icon && <entry.icon />}
      {entry.label}
    </DropdownMenuItem>
  );
}

/** What a bar button says in words, if anything. */
function barText(entry: Entry, labeled: boolean): string | null {
  if (entry.iconOnly && entry.icon) return null;
  return labeled || !entry.icon ? (entry.cap ?? entry.label) : null;
}

interface BarButtonProps {
  entry: Entry;
  labeled: boolean;
  menuSide: "top" | "bottom";
  phone: boolean;
}

/** One entry on the bar: a normal button, a menu button or a toggle. */
export function BarButton({ entry, labeled, menuSide, phone }: BarButtonProps) {
  const Icon = entry.icon;
  const showIcon = !!Icon && (!labeled || entry.iconOnly || !entry.cap);
  const text = barText(entry, labeled);
  const tip = entry.title ?? entry.label;
  const isWide = !!text || !!entry.children;
  const button = (
    <Button
      type="button"
      size={isWide ? "normal" : "icon"}
      className={isWide ? "px-2" : undefined}
      aria-label={tip}
      aria-pressed={entry.children ? undefined : entry.checked}
      onPointerDown={
        entry.onPress
          ? (event) => {
              event.preventDefault();
              entry.run?.();
            }
          : undefined
      }
      onClick={entry.children ? undefined : () => entry.run?.()}
    >
      {showIcon && Icon && <Icon />}
      {text}
      {entry.children && <ChevronDownIcon />}
    </Button>
  );
  const control = entry.children ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent side={menuSide} align="start">
        {entry.children.map((child) => (
          <MenuEntry key={child.key} entry={child} phone={phone} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    button
  );
  // A tooltip only when the bar does not already say it all.
  if (text && text === tip) return control;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {entry.children ? (
          <span className="inline-flex">{control}</span>
        ) : (
          control
        )}
      </TooltipTrigger>
      <TooltipContent side={menuSide}>{tip}</TooltipContent>
    </Tooltip>
  );
}
