import { LinkExternalIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { cn } from "@/lib/utils";
import type { AnnouncementAction } from "../../../types/alerts/announcements-schema.js";

export function ActionButtons({
  actions,
  openTab,
  onAction,
  className,
}: {
  actions: AnnouncementAction[];
  openTab: (id: string) => void;
  onAction?: (action: AnnouncementAction) => void;
  className?: string;
}) {
  if (actions.length === 0) return null;
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {actions.map((action, index) =>
        action.url ? (
          <Button
            key={index}
            asChild
            size="xs"
            variant={index === 0 ? "default" : "outline"}
          >
            <a
              href={action.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                event.stopPropagation();
                onAction?.(action);
              }}
            >
              {action.label}
              <LinkExternalIcon />
            </a>
          </Button>
        ) : (
          <Button
            key={index}
            size="xs"
            variant={index === 0 ? "default" : "outline"}
            onClick={(event) => {
              event.stopPropagation();
              openTab(action.tab!);
              onAction?.(action);
            }}
          >
            {action.label}
          </Button>
        ),
      )}
    </div>
  );
}
