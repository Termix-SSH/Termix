import type { ComponentProps } from "react";
import { useHosts } from "@/app-api";
import { HostPickerView } from "@/components/host-picker";
import { shareAllows } from "@/hosts/editor/host-permissions";

/** The hosts a snippet can run on. A shared one needs edit access. */
export function HostPicker(
  props: Omit<ComponentProps<typeof HostPickerView>, "hosts">,
) {
  const { hosts } = useHosts();
  return (
    <HostPickerView
      hosts={hosts.filter((host) => shareAllows(host, "edit"))}
      {...props}
    />
  );
}
