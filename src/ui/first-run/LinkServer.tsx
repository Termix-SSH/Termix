import { LinkServerDialog } from "@/features/sync/sync/LinkServerDialog";
import { setSyncStatus } from "@/features/sync/sync/status";
import { notifySyncChanged } from "@/lib/linked-server";
import { withPluginScope } from "@/plugin-host/scope";

// Outside the Sync page the dialog still needs the sync scope for its strings.
const Dialog = withPluginScope("sync", LinkServerDialog);

/** Desktop only: link this app to a Termix server, from the first run. */
export default function LinkServer({
  onClose,
  onLinked,
}: {
  onClose: () => void;
  onLinked: () => void;
}) {
  return (
    <Dialog
      open
      standalone
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onLinked={(status) => {
        setSyncStatus(status);
        notifySyncChanged();
        onLinked();
      }}
    />
  );
}
