import { isValidElement, type ReactNode } from "react";
import { getActionSlot } from "@/registry/action-registry";

/**
 * fill: takes the box it is given. content: full width, as tall as the
 * view. inline: as wide and tall as the view, for a toolbar button.
 * bar: as wide as the view and as tall as the bar it sits in, for a button
 * that fills a tab bar. overlay: fills the box, see-through, and only takes clicks while the view
 * draws something.
 */
export type FrameFit = "fill" | "content" | "inline" | "bar" | "overlay";

/**
 * A guess for slots whose owner did not declare a fit: toolbars, row items
 * and badges size to themselves, a tabs slot takes a whole page, anything
 * else a full width block.
 */
export function slotFit(slotId: string): FrameFit {
  if (/toolbar|actions$|badges?$|row$|\.inline$/i.test(slotId)) {
    return "inline";
  }
  if (/(tabs?|display)$/i.test(slotId)) return "fill";
  // Beside the page in a row: as wide as the plugin draws, never the row.
  if (/(left|right)Edge$/i.test(slotId)) return "bar";
  return "content";
}

/** How an extension's part sizes: labels to themselves, forms with content, views fill. */
export function extensionFit(name: string): FrameFit {
  if (/^label$/i.test(name)) return "inline";
  return /form|editor|settings/i.test(name) ? "content" : "fill";
}

/** The fit the slot's owner declared, else the guess from its id. */
export function resolveSlotFit(slotId: string): FrameFit {
  return getActionSlot(slotId)?.fit ?? slotFit(slotId);
}

/**
 * An element can't cross into a frame. A `fallback` element stays in the
 * shell and shows while the framed view draws nothing.
 */
export function splitFallback(props: Record<string, unknown>): {
  fallback: ReactNode;
  rest: Record<string, unknown>;
} {
  if (!isValidElement(props.fallback)) {
    return { fallback: undefined, rest: props };
  }
  const { fallback, ...rest } = props;
  return { fallback: fallback as ReactNode, rest };
}
