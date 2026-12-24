import * as React from "react";

export interface CardContextValue {
  /** The outer card shows a header, so an inner one leaves its own out. */
  header: boolean;
  /** Where an inner card puts its header actions. */
  actions: HTMLElement | null;
  /** The body has no padding, so a list in it runs to the card's lines. */
  flush: boolean;
}

export const CardContext = React.createContext<CardContextValue | null>(null);

/** True inside a Card, which already draws the box. */
export function useInCard(): boolean {
  return React.useContext(CardContext) !== null;
}

/** True inside a flush Card, so a list there draws no box of its own. */
export function useFlushCard(): boolean {
  return React.useContext(CardContext)?.flush ?? false;
}
