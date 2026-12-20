import { useTheme } from "@/components/theme-provider";
import { brandIconHref, useBranding } from "@/contexts/BrandingContext";
import { getBasePath } from "@/lib/base-path";
import { TriangleDownIcon } from "@/components/icons";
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

/** The logo itself opens the page menu. */
export function BrandMenuButton({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "group relative inline-flex size-control shrink-0 items-center justify-center rounded-control focus-visible:ring-1 focus-visible:ring-focus pointer-coarse:size-touch",
        className,
      )}
      {...props}
    >
      <BrandLogo className="group-hover:opacity-75 group-active:opacity-60 group-aria-expanded:opacity-60" />
      <TriangleDownIcon
        aria-hidden
        className="pointer-events-none absolute bottom-0 right-0 size-3 text-fg"
      />
    </button>
  );
}
