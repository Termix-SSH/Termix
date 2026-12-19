import { useTheme } from "@/components/theme-provider";
import { brandIconHref, useBranding } from "@/contexts/BrandingContext";
import { getBasePath } from "@/lib/base-path";
import { cn } from "@/lib/utils";

/** The custom logo, else the Termix mark in the picked accent. */
export function BrandLogo({ className }: { className?: string }) {
  const { appName, logo } = useBranding();
  const { accent } = useTheme();
  return (
    <img
      alt={appName}
      src={logo || brandIconHref(accent) || getBasePath() + "/icon.svg"}
      className={cn("size-control object-contain", className)}
    />
  );
}
