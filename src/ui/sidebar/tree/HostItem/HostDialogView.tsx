import { lazyPart } from "@/lib/lazy-part";
import type { AuthOverrideProtocol } from "@/types/auth-protocols";
import type { Host } from "@/types/ui-types";

const HostAuthOverrideModal = lazyPart(() =>
  import("@/sidebar/HostAuthOverrideModal").then(
    (m) => m.HostAuthOverrideModal,
  ),
);
const SaveTemplateDialog = lazyPart(() =>
  import("@/hosts/templates/SaveTemplateDialog").then(
    (m) => m.SaveTemplateDialog,
  ),
);
const HostLinkDialog = lazyPart(() =>
  import("@/hosts/link/HostLinkDialog").then((m) => m.HostLinkDialog),
);

export type HostDialog =
  | { kind: "override"; protocol: AuthOverrideProtocol }
  | { kind: "link" }
  | { kind: "template" };

/** The one dialog a host menu has open. */
export function HostDialogView({
  host,
  dialog,
  onClose,
}: {
  host: Host;
  dialog: HostDialog;
  onClose: () => void;
}) {
  if (dialog.kind === "link")
    return <HostLinkDialog host={host} onClose={onClose} />;
  if (dialog.kind === "template")
    return <SaveTemplateDialog host={host} onClose={onClose} />;
  return (
    <HostAuthOverrideModal
      open
      onOpenChange={(open) => !open && onClose()}
      host={host}
      protocol={dialog.protocol}
    />
  );
}
