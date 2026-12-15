import { LinkServerDialog } from "@/features/sync/sync/LinkServerDialog";
import { setSyncStatus } from "@/features/sync/sync/status";
import { notifySyncChanged } from "@/lib/linked-server";

/** Desktop only: link this app to a Termix server, from the first run. */
export default function LinkServer({
  onClose,
  onLinked,
}: {
  onClose: () => void;
  onLinked: () => void;
}) {
  return (
    <LinkServerDialog
      open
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
