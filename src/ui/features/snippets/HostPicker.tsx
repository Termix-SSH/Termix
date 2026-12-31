import type { ComponentProps } from "react";
import { useHosts } from "@/app-api";
import { HostPickerView } from "@/components/host-picker";

/** The host picker over the signed in user's hosts. */
export function HostPicker(
  props: Omit<ComponentProps<typeof HostPickerView>, "hosts">,
) {
  const { hosts } = useHosts();
  return <HostPickerView hosts={hosts} {...props} />;
}
