import { useInterfaceDefaults } from "@/shell/interface-defaults";

/** Whether the admin locked this user's look, for pickers to disable themselves. */
export function useInterfaceLocked() {
  const { template } = useInterfaceDefaults();
  return !!template?.locked;
}
