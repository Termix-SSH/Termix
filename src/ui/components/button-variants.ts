import { cva } from "class-variance-authority";

/**
 * Normal: a label with a line around it, on the hover color. Primary: the
 * one main button on a screen. Danger: red text until hovered. Ghost: no
 * box, for icon buttons in rows and tool rows. Link: looks like a link.
 * The older names map onto these so old screens keep working.
 */
export const buttonVariants = cva(
  "relative inline-flex shrink-0 select-none items-center justify-center gap-1 whitespace-nowrap rounded-control text-normal font-normal outline-none disabled:pointer-events-none disabled:text-fg-dim aria-invalid:border-error [&_svg]:pointer-events-none [&_svg]:size-icon [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        normal:
          "line-box bg-hover text-fg hover:bg-primary hover:text-primary-fg aria-expanded:bg-primary aria-expanded:text-primary-fg aria-pressed:bg-selected aria-pressed:text-selected-fg aria-checked:bg-selected aria-checked:text-selected-fg",
        primary:
          "line-box bg-primary font-strong text-primary-fg disabled:text-primary-fg disabled:opacity-60 hover:bg-selected hover:text-selected-fg aria-expanded:bg-selected aria-expanded:text-selected-fg",
        danger:
          "line-box bg-content text-error hover:border-error hover:bg-error hover:text-content",
        ghost:
          "text-fg-dim hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg aria-pressed:bg-selected aria-pressed:text-selected-fg",
        link: "text-link hover:underline",
        // Older names.
        default:
          "line-box bg-primary font-strong text-primary-fg disabled:text-primary-fg disabled:opacity-60 hover:bg-selected hover:text-selected-fg aria-expanded:bg-selected aria-expanded:text-selected-fg",
        outline:
          "line-box bg-hover text-fg hover:bg-primary hover:text-primary-fg aria-expanded:bg-primary aria-expanded:text-primary-fg",
        secondary:
          "line-box bg-hover text-fg hover:bg-primary hover:text-primary-fg aria-expanded:bg-primary aria-expanded:text-primary-fg",
        destructive:
          "line-box bg-content text-error hover:border-error hover:bg-error hover:text-content",
      },
      size: {
        normal: "h-control px-3 pointer-coarse:min-h-touch",
        icon: "size-control pointer-coarse:size-touch",
        // Older names; one control height now.
        default: "h-control px-3 pointer-coarse:min-h-touch",
        xs: "h-control px-2 pointer-coarse:min-h-touch",
        sm: "h-control px-2 pointer-coarse:min-h-touch",
        lg: "h-control px-3 pointer-coarse:min-h-touch",
        large: "h-control px-3 pointer-coarse:min-h-touch",
        "icon-xs": "size-control pointer-coarse:size-touch",
        "icon-sm": "size-control pointer-coarse:size-touch",
        "icon-lg": "size-control pointer-coarse:size-touch",
      },
    },
    // After the size, whose height and padding a link does not have.
    compoundVariants: [{ variant: "link", class: "h-auto px-0" }],
    defaultVariants: {
      variant: "normal",
      size: "normal",
    },
  },
);
