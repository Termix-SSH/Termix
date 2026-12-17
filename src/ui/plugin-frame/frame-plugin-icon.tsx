import { lazy, Suspense, type ComponentType } from "react";
import { Puzzle, type LucideProps } from "lucide-react";
import { iconFileName } from "./frame-icons";

type Icon = ComponentType<LucideProps>;

const made = new Map<string, Icon>();
const NAME = /^[A-Za-z][A-Za-z0-9]*$/;

function Nothing() {
  return null;
}

/**
 * True when the name has the shape of a Lucide name ("Sparkles"). Whether
 * Lucide really has it is known only once the icon list loads.
 */
export function hasPluginIcon(name: string): boolean {
  return NAME.test(name);
}

function iconFor(name: string, missing: Icon): Icon {
  const key = `${name}|${missing === Puzzle ? "p" : "n"}`;
  const ready = made.get(key);
  if (ready) return ready;
  const icon = lazy(async () => {
    const { iconLoaders } = await import("./frame-icon-loaders");
    const load = iconLoaders[iconFileName(name)];
    if (!load) return { default: missing };
    return (await load()) as { default: Icon };
  }) as unknown as Icon;
  made.set(key, icon);
  return icon;
}

/**
 * A Lucide icon named by an old plugin ("Sparkles"), loaded only when drawn.
 * An unknown name gets the plugin glyph, so a typo still shows a row, or
 * nothing when missing is "none".
 */
export function PluginIcon({
  name,
  missing = "glyph",
  ...props
}: { name?: string; missing?: "glyph" | "none" } & LucideProps) {
  const Icon =
    name && hasPluginIcon(name)
      ? iconFor(name, missing === "none" ? Nothing : Puzzle)
      : missing === "none"
        ? Nothing
        : Puzzle;
  return (
    <Suspense
      fallback={<Puzzle {...props} style={{ ...props.style, opacity: 0 }} />}
    >
      <Icon {...props} />
    </Suspense>
  );
}
