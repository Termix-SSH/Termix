import { cn } from "@/lib/utils";

export interface PreviewLayout {
  sidebarSide: "left" | "right";
  tabBar: "off" | "top" | "bottom";
  toolRow: "top" | "left";
  bottomBar: "always" | "busy" | "off";
}

/** A short gray bar standing in for text. */
function Text({ className }: { className?: string }) {
  return <span className={cn("block h-1 rounded-pill bg-hover", className)} />;
}

function Tabs({ bottom }: { bottom: boolean }) {
  return (
    <div
      data-part="tab-bar"
      className={cn(
        "flex h-3 shrink-0 items-stretch gap-1 bg-frame px-1",
        bottom ? "line-t" : "line-b",
      )}
    >
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className={cn(
            "flex w-1/6 items-center px-1",
            bottom ? "mb-1 rounded-b-control" : "mt-1 rounded-t-control",
            index === 0 && "bg-content",
          )}
        >
          <Text className="w-full" />
        </span>
      ))}
    </div>
  );
}

function ToolRow({ side }: { side: boolean }) {
  const pills = [0, 1, 2, 3].map((index) => (
    <span
      key={index}
      className={cn(
        "block rounded-pill",
        side ? "h-1 w-full" : "h-1 w-1/6",
        index === 0 ? "bg-selected" : "bg-hover",
      )}
    />
  ));
  return (
    <div
      data-part="tool-row"
      className={cn(
        "flex shrink-0 gap-2 p-1",
        side ? "w-1/6 flex-col line-r" : "items-center line-b",
      )}
    >
      {pills}
    </div>
  );
}

/**
 * A small picture of the window in the chosen layout: sidebar side, tab bar,
 * host tools and bottom bar. Drawn from the theme, so it follows it.
 */
export function LayoutPreview({
  layout,
  label,
  className,
}: {
  layout: PreviewLayout;
  /** What the picture shows, for screen readers. */
  label: string;
  className?: string;
}) {
  const right = layout.sidebarSide === "right";
  const side = layout.toolRow === "left";
  return (
    <div
      role="img"
      aria-label={label}
      data-slot="layout-preview"
      className={cn(
        "flex aspect-video w-full max-w-form-width flex-col overflow-hidden rounded-card line-box bg-content",
        className,
      )}
    >
      <div className={cn("flex min-h-0 flex-1", right && "flex-row-reverse")}>
        <div
          data-part="sidebar"
          className={cn(
            "flex w-1/4 shrink-0 flex-col gap-2 bg-frame p-2",
            right ? "line-l" : "line-r",
          )}
        >
          <Text className="w-3/4" />
          <Text className="w-1/2" />
          <Text className="w-2/3" />
          <Text className="w-1/2" />
          <span className="mt-auto flex items-center justify-between">
            <Text className="w-1/3" />
            {layout.bottomBar === "off" && (
              <span
                data-part="jobs-indicator"
                className="block size-1 rounded-pill bg-accent"
              />
            )}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {layout.tabBar === "top" && <Tabs bottom={false} />}
          <div className={cn("flex min-h-0 flex-1", !side && "flex-col")}>
            <ToolRow side={side} />
            <div className="flex flex-1 flex-col gap-2 p-2">
              <Text className="w-2/3" />
              <Text className="w-1/2" />
              <Text className="w-3/4" />
            </div>
          </div>
          {layout.tabBar === "bottom" && <Tabs bottom />}
        </div>
      </div>
      {layout.bottomBar !== "off" && (
        <div
          data-part="bottom-bar"
          className="flex h-2 shrink-0 items-center gap-2 bg-frame px-2 line-t"
        >
          <Text className="w-1/6" />
          {layout.bottomBar === "busy" && (
            <span className="ml-auto block h-1 w-1/6 rounded-pill bg-accent" />
          )}
        </div>
      )}
    </div>
  );
}
