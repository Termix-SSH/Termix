import { useEffect, useRef, type ReactNode } from "react";

/**
 * A form is off while it sends, which drops the keyboard focus. After a failed
 * try it goes back to the field it was in, with its text selected.
 */
export function KeepFocus({
  busy,
  children,
}: {
  busy: boolean;
  children: ReactNode;
}) {
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const field = last.current;
    if (busy || !field?.isConnected) return;
    if (document.activeElement && document.activeElement !== document.body)
      return;
    field.focus();
    if (field instanceof HTMLInputElement) field.select();
  }, [busy]);
  return (
    <div
      className="contents"
      onFocusCapture={(event) => {
        last.current = event.target as HTMLElement;
      }}
    >
      {children}
    </div>
  );
}
