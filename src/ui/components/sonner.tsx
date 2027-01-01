import { useTheme } from "@/look/use-theme";
import { Spinner } from "@/components/spinner";
import { Toaster as Sonner } from "sonner";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { useDirection } from "@/i18n/direction";

type ToasterProps = React.ComponentProps<typeof Sonner>;

// Clear of the status bar by one spacing step.
const OFFSET = {
  top: "calc(var(--tmx-space-4) + env(safe-area-inset-top))",
  bottom:
    "calc(var(--tmx-status-bar) + var(--tmx-space-4) + env(safe-area-inset-bottom))",
  right: "var(--tmx-space-4)",
  left: "var(--tmx-space-4)",
};

const TOAST_BOX =
  "w-full rounded-card line-box bg-frame p-3 text-normal text-fg shadow-menu";

/**
 * Toasts float, so they have the frame color, the line and the menu shadow.
 * They show and go at once; the state is in the icon's color. They list
 * open instead of stacking, so nothing needs a hover to be read.
 */
const Toaster = ({ position, ...props }: ToasterProps) => {
  const { mode } = useTheme();
  const dir = useDirection();
  const { t } = useTranslation();
  // A corner is picked for left to right.
  const corner =
    dir === "rtl"
      ? (position?.replace(/left|right/, (side) =>
          side === "left" ? "right" : "left",
        ) as ToasterProps["position"])
      : position;

  return (
    <Sonner
      theme={mode}
      dir={dir}
      position={corner}
      className="toaster group"
      expand
      // The library's own loader is drawn in its own grey.
      icons={{ loading: <Spinner decorative /> }}
      // Long enough to read twice. Hovering or focusing one holds them all.
      duration={8000}
      // Not Alt+T, which a shell uses.
      hotkey={["ctrlKey", "shiftKey", "F7"]}
      containerAriaLabel={t("common.messages")}
      gap={8}
      offset={OFFSET}
      mobileOffset={OFFSET}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: cn("flex items-center gap-2", TOAST_BOX),
          title: "font-strong",
          description: "whitespace-pre-line text-fg-dim",
          actionButton:
            "ms-auto h-control shrink-0 rounded-control line-box bg-primary px-3 font-strong text-primary-fg hover:bg-selected hover:text-selected-fg",
          cancelButton:
            "h-control shrink-0 rounded-control line-box bg-hover px-3 text-fg hover:bg-primary hover:text-primary-fg",
          closeButton: "text-fg-dim hover:text-fg",
          // Sonner only gives the icon slot a size and position in styled mode;
          // without it the loading spinner sits in the toast corner.
          // Sonner paints the spinner's bars its own gray, outside any layer.
          icon: "relative flex size-4 shrink-0 items-center justify-center [&_.sonner-loading-bar]:bg-fg-dim!",
          success: "[&_[data-icon]]:text-ok",
          info: "[&_[data-icon]]:text-link",
          warning: "[&_[data-icon]]:text-warn",
          error: "[&_[data-icon]]:text-error",
        },
      }}
      {...props}
    />
  );
};

/**
 * The body of a `toast.custom`. Sonner puts the toast classes, and so the box,
 * on every toast, so this adds no box of its own. It sits in the title slot,
 * which is bold.
 */
function ToastCard({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-2 font-normal",
        className,
      )}
      {...props}
    />
  );
}

export { Toaster, ToastCard };
