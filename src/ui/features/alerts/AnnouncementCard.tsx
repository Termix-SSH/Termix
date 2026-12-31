import { XIcon } from "@/components/icons";
import { Button, IconButton } from "@/components/button";
import { ToastCard } from "@/components/sonner";
import type { AlertItem } from "../../../types/alerts/types.js";
import { ActionButtons } from "./actions";
import { itemActions } from "./announcement-item";
import { Markdown } from "./markdown";

/**
 * A card that stays on screen until closed, for an announcement that asks
 * for one. Rendered by core's toaster, outside this plugin's providers, so
 * it takes what it needs as props.
 */
export function AnnouncementCard({
  item,
  labels,
  openTab,
  onClose,
  onView,
}: {
  item: AlertItem;
  labels: { close: string; view: string };
  openTab: (id: string) => void;
  onClose: () => void;
  onView: () => void;
}) {
  return (
    <ToastCard role="region" aria-label={item.title}>
      <div className="flex items-start gap-2">
        <span className="flex-1 text-normal font-strong">{item.title}</span>
        <IconButton label={labels.close} onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      {item.body && (
        <Markdown
          text={item.body}
          className="max-h-side-list overflow-y-auto text-small text-fg-dim"
        />
      )}
      <ActionButtons
        actions={itemActions(item) ?? []}
        openTab={openTab}
        onAction={onClose}
      />
      <Button variant="link" className="self-start" onClick={onView}>
        {labels.view}
      </Button>
    </ToastCard>
  );
}
