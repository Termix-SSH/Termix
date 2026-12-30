import { useEffect, useRef, useState } from "react";
import type { HostFormErrors } from "./host-validation";

/** The More settings group holding an error that is not on the main form. */
export function errorGroup(errors: HostFormErrors): string {
  if (errors.ip || errors.sshPort || errors.customFields) return "";
  if (errors.wake) return "network";
  return errors.webPages ? "web-endpoint" : "";
}

/** Brings the first wrong field into view and focuses it. */
function showFirstError(root: HTMLElement) {
  const found =
    root.querySelector<HTMLElement>('[aria-invalid="true"]') ??
    root.querySelector<HTMLElement>('[data-slot="error-line"]');
  if (!found) return;
  for (
    let block = found.closest("details");
    block;
    block = block.parentElement?.closest("details") ?? null
  )
    block.open = true;
  found.scrollIntoView({ block: "center" });
  found.focus({ preventScroll: true });
}

/** `reveal` shows the first error once the form has drawn it. */
export function useRevealError() {
  const fields = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (asked && fields.current) showFirstError(fields.current);
  }, [asked]);
  return { fields, reveal: () => setAsked((count) => count + 1) };
}
