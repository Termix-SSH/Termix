import { lazy, Suspense, type ComponentType } from "react";
import { Puzzle, type LucideProps } from "lucide-react";
import dynamicIconImports from "lucide-react/dynamicIconImports";
import { iconFileName } from "./frame-icons";

type Icon = ComponentType<LucideProps>;
type Loader = () => Promise<{ default: Icon }>;

const loaders = dynamicIconImports as unknown as Record<string, Loader>;
const made = new Map<string, Icon>();

/** True when Lucide has an icon by this name ("Sparkles"). */
export function hasPluginIcon(name: string): boolean {
  return Object.hasOwn(loaders, iconFileName(name));
}

function iconFor(name: string): Icon {
  const ready = made.get(name);
  if (ready) return ready;
  const load = hasPluginIcon(name) ? loaders[iconFileName(name)] : undefined;
  const icon = load ? (lazy(load) as unknown as Icon) : Puzzle;
  made.set(name, icon);
  return icon;
}

/**
 * A Lucide icon named by an old plugin ("Sparkles"), loaded only when drawn.
 * An unknown name gets the plugin glyph, so a typo still shows a row.
 */
export function PluginIcon({
  name,
  ...props
}: { name?: string } & LucideProps) {
  const Icon = name ? iconFor(name) : Puzzle;
  return (
    <Suspense
      fallback={<Puzzle {...props} style={{ ...props.style, opacity: 0 }} />}
    >
      <Icon {...props} />
    </Suspense>
  );
}
