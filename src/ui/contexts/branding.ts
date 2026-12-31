import { brandMarkUrl } from "@/theme/brand-mark";
import { TOKENS_BY_NAME } from "@/theme/tokens";
import { createContext, useContext } from "react";
import type { BrandingSettings } from "@/api/settings-api";

export const DEFAULT_APP_NAME = "Termix";

export interface BrandingContextValue {
  ready: boolean;
  appName: string;
  tagline: string;
  logo: string | null;
  /** Re-applies a freshly saved BrandingSettings without a page reload. */
  applyBranding: (settings: BrandingSettings) => void;
}

export const BrandingContext = createContext<BrandingContextValue>({
  ready: false,
  appName: DEFAULT_APP_NAME,
  tagline: "",
  logo: null,
  applyBranding: () => {},
});

/** The Termix mark in a picked accent, or null to keep the bundled icon. */
export function brandIconHref(accent: string | null): string | null {
  if (!accent) return null;
  return brandMarkUrl(String(TOKENS_BY_NAME.get("content")!.dark), accent);
}

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}
