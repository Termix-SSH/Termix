import { createElement, forwardRef, type ReactElement } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";
import { decodeIconValue } from "@/plugin-frame/frame-icons";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { hasPluginIcon } from "@/plugin-frame/has-plugin-icon";

const named = new Map<string, LucideIcon>();

/** A Lucide icon by name that loads its own file when first drawn. */
function byName(name: string): LucideIcon | undefined {
  if (!hasPluginIcon(name)) return undefined;
  let icon = named.get(name);
  if (!icon) {
    icon = forwardRef<SVGSVGElement, LucideProps>(
      function NamedIcon(props, ref) {
        return createElement(PluginIcon, { name, ...props, ref });
      },
    ) as LucideIcon;
    named.set(name, icon);
  }
  return icon;
}

/** A plugin's wire icon in the shell, loading only the icons it draws. */
export function decodeHostIconValue(
  value: unknown,
): LucideIcon | ReactElement | undefined {
  return decodeIconValue(value, byName);
}
