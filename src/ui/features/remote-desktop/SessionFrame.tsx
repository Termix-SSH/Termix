import type React from "react";
import { Pane } from "@/components/pane";
import type { ToolbarPosition } from "./toolbar-settings.ts";
import type { useSessionFullscreen } from "./use-session-fullscreen.ts";

interface SessionFrameProps {
  ref: React.Ref<HTMLElement>;
  /** Null when the host hides it. */
  toolbar: React.ReactNode;
  position: ToolbarPosition;
  screen: ReturnType<typeof useSessionFullscreen>;
  /** For a picture that takes every pointer move, such as a framed page. */
  hideOnLeave?: boolean;
  /** The picture and whatever sits beside it. */
  children: React.ReactNode;
  /** Drawn outside the row, such as the extra monitor windows. */
  after?: React.ReactNode;
}

/**
 * The toolbar above or below the session. In full screen it floats over the
 * picture and shows only while the pointer is at the top edge or on the bar.
 */
export function SessionFrame({
  ref,
  toolbar,
  position,
  screen,
  hideOnLeave = false,
  children,
  after,
}: SessionFrameProps) {
  const floating = screen.fullscreen && !!toolbar;
  return (
    <Pane ref={ref} className="relative flex h-full w-full flex-col">
      {floating ? (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 z-40 h-2"
            onPointerEnter={() => screen.setRevealed(true)}
            onClick={() => screen.setRevealed(true)}
          />
          {screen.revealed && (
            <div
              className="absolute inset-x-0 top-0 z-50 p-2"
              onPointerLeave={
                hideOnLeave ? () => screen.setRevealed(false) : undefined
              }
            >
              {toolbar}
            </div>
          )}
        </>
      ) : (
        position === "top" && toolbar
      )}
      <Pane
        edge={toolbar && !floating && position === "top" ? "top" : "none"}
        onPointerMove={
          floating && screen.revealed
            ? () => screen.setRevealed(false)
            : undefined
        }
        className="flex min-h-0 w-full flex-1"
      >
        {children}
      </Pane>
      {!floating && position === "bottom" && toolbar}
      {after}
    </Pane>
  );
}
