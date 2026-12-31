import { useRef, type ReactNode } from "react";

/** A widget's content as a link. Dragging the widget does not open it. */
export function WidgetLink({
  url,
  off,
  className,
  children,
}: {
  url?: string;
  /** Plain content, for a widget that is not live. */
  off?: boolean;
  className: string;
  children: ReactNode;
}) {
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  if (off || !url) return children;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onMouseDown={(e) => {
        pressedAt.current = { x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        const start = pressedAt.current;
        pressedAt.current = null;
        if (
          start &&
          (Math.abs(e.clientX - start.x) > 4 ||
            Math.abs(e.clientY - start.y) > 4)
        )
          e.preventDefault();
      }}
    >
      {children}
    </a>
  );
}
