import { useState } from "react";
import type { Host } from "@/types/ui-types";
import { HostDialogView, type HostDialog } from "./HostDialogView";

/**
 * The dialogs a host's menu opens. Draw `element` outside the row: a dialog's
 * clicks would otherwise reach the row behind it and connect the host.
 */
export function useHostDialogs(host: Host) {
  const [dialog, setDialog] = useState<HostDialog | null>(null);
  return {
    show: setDialog,
    element: dialog && (
      <HostDialogView
        host={host}
        dialog={dialog}
        onClose={() => setDialog(null)}
      />
    ),
  };
}
