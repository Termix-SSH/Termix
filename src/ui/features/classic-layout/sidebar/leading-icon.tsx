import * as sdkUi from "@/plugin-host/sdk-ui";
import type { ComponentType, ReactNode } from "react";

interface LeadingIconProps {
  host: unknown;
  size?: "compact" | "large";
  className?: string;
  fallback?: ReactNode;
}

// Termix 26.12.0 and newer. Older cores have no plugin host icons.
const CoreLeadingIcon = (
  "HostLeadingIcon" in sdkUi
    ? (sdkUi as unknown as Record<string, unknown>).HostLeadingIcon
    : undefined
) as ComponentType<LeadingIconProps> | undefined;

/** The icon a plugin gives a host, drawn left of its name. */
export function LeadingIcon(props: LeadingIconProps) {
  return CoreLeadingIcon ? <CoreLeadingIcon {...props} /> : null;
}
