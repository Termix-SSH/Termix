import type { Host } from "@/types/ui-types";
import { HostRowMenu } from "./HostRowMenu";
import type { HostMenuCallbacks } from "./HostRowMenuItems";
import { useHostDialogs } from "./use-host-dialogs";
import { useHostRowActions, type OpenHostTab } from "./use-host-row-actions";

/** The host menu on its own, for a list that draws its own rows. */
export function HostMenu({
  host,
  position,
  open,
  onOpenChange,
  onOpenTab,
  ...callbacks
}: HostMenuCallbacks & {
  host: Host;
  position: { x: number; y: number };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenTab: OpenHostTab;
}) {
  const row = useHostRowActions(host, {
    onOpenTab,
    hostClickBehavior: "newTab",
  });
  const dialogs = useHostDialogs(host);
  return (
    <>
      <HostRowMenu
        host={host}
        row={row}
        open={open}
        onOpenChange={onOpenChange}
        position={position}
        onClearPosition={() => {}}
        triggerClass=""
        onDialog={dialogs.show}
        {...callbacks}
      />
      {dialogs.element}
    </>
  );
}
