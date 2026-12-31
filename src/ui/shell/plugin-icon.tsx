import { pluginIcon, type IconProps } from "@/shell/plugin-icon-component";

/** Draws a plugin's icon through pluginIcon. */
export function PluginIcon({ icon, ...props }: IconProps & { icon: unknown }) {
  const Icon = pluginIcon(icon);
  return <Icon {...props} />;
}
