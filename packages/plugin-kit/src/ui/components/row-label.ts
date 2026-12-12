import { createContext, useContext } from "react";

/** The id of the label next to a control, so the control is named by it. */
export const RowLabelContext = createContext<string | undefined>(undefined);

/** The aria-labelledby for a control that has no name of its own. */
export function useRowLabel(props: {
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}): string | undefined {
  const rowLabel = useContext(RowLabelContext);
  if (props["aria-labelledby"]) return props["aria-labelledby"];
  // An id usually has its own <label htmlFor>.
  return props["aria-label"] || props.id ? undefined : rowLabel;
}
