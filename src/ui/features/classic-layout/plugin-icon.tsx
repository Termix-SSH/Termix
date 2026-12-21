import { isValidElement, type ComponentType } from "react";
import { PlugIcon } from "@/components/icons";

type IconProps = { className?: string; size?: number | string };

const elementIcons = new WeakMap<object, ComponentType<IconProps>>();

/**
 * A plugin's icon as something a layout can draw. Older Termix versions can
 * hand over an undefined icon (one that is not a Lucide icon) or an element,
 * and drawing either as a component takes the whole layout down. Those get
 * the plugin glyph, or the element as it is.
 */
export function pluginIcon(icon: unknown): ComponentType<IconProps> {
  if (typeof icon === "function") return icon as ComponentType<IconProps>;
  if (icon && typeof icon === "object") {
    if (isValidElement(icon)) {
      let drawn = elementIcons.get(icon);
      if (!drawn) {
        const element = icon;
        drawn = () => element;
        elementIcons.set(icon, drawn);
      }
      return drawn;
    }
    if (typeof (icon as { $$typeof?: unknown }).$$typeof === "symbol") {
      return icon as ComponentType<IconProps>;
    }
  }
  return PlugIcon;
}

/** Draws a plugin's icon through pluginIcon. */
export function PluginIcon({ icon, ...props }: IconProps & { icon: unknown }) {
  const Icon = pluginIcon(icon);
  return <Icon {...props} />;
}
