import { useCallback, useState } from "react";
import { useTranslation, type TabProps } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { DeviceDesktopIcon } from "@/components/icons";
import { PluginComponent } from "@/plugin-host/component-registry";
import { openGuestScreen, type ConsoleKind } from "./api";
import { createConsoleLink } from "./console-link";

/** What the Guests table puts on a console tab. */
export interface ConsoleTabData {
  hostId: number;
  vmid: number;
  name: string;
  kind: ConsoleKind;
}

/** A container's shell or a VM's serial port, in the built-in terminal. */
export function GuestTerminalTab({
  tab,
  host,
  label,
  isVisible,
  isFocusedPane,
  inSplit,
  handleRef,
  shell,
}: TabProps) {
  const data = tab.data as unknown as ConsoleTabData;
  const [link] = useState(() =>
    createConsoleLink({
      ...data,
      detail: `${data.vmid} | ${host?.name ?? ""}`,
    }),
  );
  return (
    <PluginComponent
      id="terminal.link"
      link={link}
      name={data.name}
      tabId={tab.id}
      label={label}
      isVisible={isVisible}
      isFocusedPane={isFocusedPane}
      inSplit={inSplit}
      handleRef={handleRef}
      onClose={() => shell.closeTab(tab.id)}
    />
  );
}

/** A VM's screen, in the remote desktop session. */
export function GuestScreenTab({ tab, host, isVisible, handleRef }: TabProps) {
  const { t } = useTranslation();
  const { hostId, vmid, name } = tab.data as unknown as ConsoleTabData;
  const openScreen = useCallback(
    () => openGuestScreen(hostId, vmid),
    [hostId, vmid],
  );
  return (
    <PluginComponent
      id="remote-desktop.screen"
      name={name}
      detail={host?.name ?? ""}
      openScreen={openScreen}
      tabId={tab.id}
      isVisible={isVisible}
      handleRef={handleRef}
      fallback={
        <EmptyState icon={DeviceDesktopIcon} title={t("errors.noScreen")} />
      }
    />
  );
}
