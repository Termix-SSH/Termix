import { useTheme } from "@/components/use-theme";
import { useBranding } from "@/contexts/branding";
import { brandIconHref } from "@/contexts/branding";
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
      <span className="relative size-control shrink-0">
        <BrandLogo className="group-hover:opacity-75 group-active:opacity-60 group-aria-expanded:opacity-60" />
        <TriangleDownIcon
          aria-hidden
          className="pointer-events-none absolute -bottom-1 -inset-e-1 size-icon text-fg"
        />
      </span>
    </button>
  );
}
