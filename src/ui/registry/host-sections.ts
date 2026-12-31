import type { ComponentType } from "react";
import type { Host } from "@/types/ui-types";
import { byOrderThenId, createRegistry } from "@/lib/registry";
import type { TabShellCallbacks } from "@/registry/tab-registry";

export interface HostSectionRenderProps {
  host: Host;
  isVisible: boolean;
  shell: TabShellCallbacks;
}

/**
 * A card a plugin adds to the host overview.
 */
interface HostSectionDef {
  id: string;
  pluginId?: string;
  titleKey: string;
  order?: number;
  when: (host: Host) => boolean;
  component: ComponentType<HostSectionRenderProps>;
}

const sections = createRegistry<HostSectionDef>(byOrderThenId);

export const registerHostSection = sections.register;
export const useHostSections = sections.useList;
