import { setAppTitle } from "@/lib/page-title";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getBranding, type BrandingSettings } from "@/api/settings-api";
import { useTheme } from "@/components/use-theme.ts";
import {
  BRANDING_ICON_SELECTORS,
  captureDefaultIconHrefs,
  nextIconHref,
} from "./branding-document.ts";
import { brandIconHref } from "@/contexts/branding.ts";
import { BrandingContext, DEFAULT_APP_NAME } from "@/contexts/branding";

const DEFAULT_ICON_HREFS: Record<string, string> = {};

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
        setAppTitle(settings.appName);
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
    setAppTitle(settings.appName);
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
