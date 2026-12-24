/**
 * True when the name has the shape of a Lucide name ("Sparkles"). Whether
 * Lucide really has it is known only once the icon list loads.
 */

export function hasPluginIcon(name: string): boolean {
  return NAME.test(name);
}

export const NAME = /^[A-Za-z][A-Za-z0-9]*$/;
