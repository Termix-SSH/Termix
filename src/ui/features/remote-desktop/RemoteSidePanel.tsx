import type { ComponentType } from "react";
import { useSlotContributions } from "@/app-api";
import { Pane } from "@/components/pane";
import { REMOTE_DESKTOP_SIDE_PANEL_SLOT } from "./toolbar-items";

export interface RemoteSidePanelState {
  id: string;
  props: Record<string, unknown>;
}

/**
 * A panel another plugin docks beside the display, like the share panel.
 * A toolbar action opens it with `openSidePanel(id, props)`.
 */
export function RemoteSidePanel({
  panel,
  hostId,
  onClose,
}: {
  panel: RemoteSidePanelState;
  hostId?: number;
  onClose: () => void;
}) {
  const contributions = useSlotContributions(REMOTE_DESKTOP_SIDE_PANEL_SLOT);
  const contribution = contributions.find(
    (entry) => entry.actionId === panel.id && entry.component,
  );
  if (!contribution?.component) return null;
  const Panel = contribution.component as ComponentType<
    Record<string, unknown>
  >;
  return (
    <Pane
      as="aside"
      edge="start"
      className="flex h-full w-side-list max-w-full shrink-0 flex-col"
    >
      <Panel
        panelProps={panel.props}
        hostId={hostId}
        onClose={onClose}
        placed
      />
    </Pane>
  );
}
