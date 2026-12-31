import type { ComponentType, ReactNode } from "react";
import type { ExtensionContribution } from "@/app-api";

/** Ways to connect in Quick Connect that are not a host and an address. */
export const QUICK_CONNECT_POINT = "quickConnect.forms";

export interface QuickConnectForm extends ExtensionContribution {
  title: () => string;
  icon: ComponentType<{ className?: string }>;
  /** Not offered at phone width. */
  hideOnPhone?: boolean;
  components: {
    /** The whole form. It draws `protocolRow` first, so the choice stays put. */
    form: ComponentType<{ protocolRow: ReactNode }>;
  };
}
