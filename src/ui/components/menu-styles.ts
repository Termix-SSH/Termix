/**
 * The look shared by the dropdown menu and the right click menu. Menus float,
 * so they have the frame color, the line and the menu shadow.
 */
export const menuContentClass =
  "z-50 min-w-menu overflow-x-hidden overflow-y-auto rounded-card line-box bg-frame p-1 text-normal text-fg shadow-menu outline-none";

export const menuItemClass =
  "relative flex h-row cursor-default select-none items-center gap-2 rounded-control px-2 text-normal text-fg outline-none data-highlighted:bg-hover data-disabled:pointer-events-none data-disabled:text-fg-dim data-[variant=danger]:text-error data-[variant=danger]:data-highlighted:bg-error data-[variant=danger]:data-highlighted:text-content data-inset:pl-6 pointer-coarse:min-h-touch [&_svg]:size-icon [&_svg]:shrink-0";

export const menuCheckItemClass = `${menuItemClass} pr-6`;

export const menuIndicatorClass =
  "pointer-events-none absolute right-2 flex items-center justify-center";

export const menuLabelClass =
  "flex h-row items-center px-2 text-small text-fg-dim data-inset:pl-6";

export const menuSeparatorClass = "-mx-1 my-1 line-t";

export const menuShortcutClass = "ml-auto pl-4 text-small text-fg-dim";
