import { useTheme } from "@/components/theme-provider";
import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

// Clear of the status bar by one spacing step.
const OFFSET = {
  bottom: "calc(var(--tmx-status-bar) + var(--tmx-space-4))",
  right: "var(--tmx-space-4)",
  left: "var(--tmx-space-4)",
};

/**
 * Toasts float, so they have the frame color, the line and the menu shadow.
 * They show and go at once; the state is in the icon's color. They list
 * open instead of stacking, so nothing needs a hover to be read.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { mode } = useTheme();

  return (
    <Sonner
      theme={mode}
      className="toaster group"
      expand
      gap={8}
      offset={OFFSET}
      mobileOffset={OFFSET}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-full items-start gap-2 rounded-card line-box bg-frame p-3 text-normal text-fg shadow-menu",
          title: "font-strong",
          description: "text-fg-dim",
          actionButton:
            "ml-auto h-control shrink-0 rounded-control line-box bg-primary px-3 font-strong text-primary-fg hover:bg-selected hover:text-selected-fg",
          cancelButton:
            "h-control shrink-0 rounded-control line-box bg-hover px-3 text-fg hover:bg-primary",
          closeButton: "text-fg-dim hover:text-fg",
          icon: "shrink-0",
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

export { Toaster };
