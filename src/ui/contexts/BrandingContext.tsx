/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getBranding, type BrandingSettings } from "@/api/settings-api";
import { useTheme } from "@/components/theme-provider";
import { brandMarkUrl } from "@/theme/brand-mark";
import { TOKENS_BY_NAME } from "@/theme/tokens";
import {
  BRANDING_ICON_SELECTORS,
  captureDefaultIconHrefs,
  nextIconHref,
} from "./branding-document.ts";

const DEFAULT_APP_NAME = "Termix";
const DEFAULT_ICON_HREFS: Record<string, string> = {};

interface BrandingContextValue {
  ready: boolean;
  appName: string;
  tagline: string;
  logo: string | null;
  /** Re-applies a freshly saved BrandingSettings without a page reload. */
  applyBranding: (settings: BrandingSettings) => void;
}

const BrandingContext = createContext<BrandingContextValue>({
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

function applyDocumentIcons(logo: string | null, accent: string | null): void {
  captureDefaultIconHrefs(DEFAULT_ICON_HREFS, (selector) =>
    document.querySelector<HTMLLinkElement>(selector),
  );
  for (const selector of BRANDING_ICON_SELECTORS) {
    const link = document.querySelector<HTMLLinkElement>(selector);
    if (!link) continue;
    // Phones don't take an SVG home screen icon, so only the tab icon.
    const accentHref =
      selector === 'link[rel="icon"]' ? brandIconHref(accent) : null;
    const next = nextIconHref(
      logo,
      DEFAULT_ICON_HREFS[selector],
      link.href,
      accentHref,
    );
    if (link.href !== next) link.href = next;
  }
}

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [branding, setBranding] = useState<BrandingSettings>({
    appName: DEFAULT_APP_NAME,
    tagline: "",
    logo: null,
  });

  useEffect(() => {
    let cancelled = false;
    getBranding()
      .then((settings) => {
        if (cancelled) return;
        setBranding(settings);
        document.title = settings.appName;
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const applyBranding = useCallback((settings: BrandingSettings) => {
    setBranding(settings);
    document.title = settings.appName;
  }, []);

  const { accent } = useTheme();
  useEffect(() => {
    applyDocumentIcons(branding.logo, accent);
  }, [branding.logo, accent]);

  const value = useMemo(
    () => ({
      ready,
      appName: branding.appName,
      tagline: branding.tagline,
      logo: branding.logo,
      applyBranding,
    }),
    [ready, branding, applyBranding],
  );

  return (
    <BrandingContext.Provider value={value}>
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}
