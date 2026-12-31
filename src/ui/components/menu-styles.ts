/**
 * The look shared by every menu, select list and popover. Menus float, so
 * they have the frame color, the line and the menu shadow. When any item
 * starts with an icon, `menu-box` (theme.css) keeps that icon column for
 * every item and label, so all labels start at one place.
 */
export const menuContentClass =
  "menu-box z-50 min-w-menu overflow-x-hidden overflow-y-auto rounded-card line-box bg-frame p-1 text-normal text-fg shadow-menu outline-none";

/** On a phone a submenu has no room beside its menu, so it opens over it. */
export const PHONE_SUB_OFFSET = -160;

export const menuItemClass =
  "menu-item relative flex min-h-row cursor-default select-none items-center gap-2 rounded-control px-2 text-normal text-fg outline-none data-highlighted:bg-hover data-disabled:pointer-events-none data-disabled:text-fg-dim data-[variant=danger]:text-error data-[variant=danger]:data-highlighted:bg-error data-[variant=danger]:data-highlighted:text-content data-inset:ps-6 pointer-coarse:min-h-touch [&_svg]:size-icon [&_svg]:shrink-0";

export const menuCheckItemClass = `${menuItemClass} pe-6`;

export const menuIndicatorClass =
  "pointer-events-none absolute inset-e-2 flex items-center justify-center";

export const menuLabelClass =
  "menu-label flex h-row items-center px-2 text-small text-fg-dim data-inset:ps-6";

export const menuSeparatorClass = "-mx-1 my-1 line-t first:hidden last:hidden";

export const menuShortcutClass = "ms-auto ps-4 text-small text-fg-dim";

/**
 * A plain button drawn as a menu item, for hand made lists that are not
 * Radix menus (pickers, point menus). Set `data-selected` on the picked one.
 */
export const menuButtonClass = `${menuItemClass} w-full text-start hover:bg-hover focus-visible:bg-hover disabled:pointer-events-none disabled:text-fg-dim data-selected:bg-selected data-selected:text-selected-fg`;

/** The danger item, like Close or Delete, as a plain button. */
export const menuDangerButtonClass = `${menuButtonClass} text-error hover:bg-error hover:text-content`;

/** The search row at the top of a picker list. */
export const menuSearchRowClass = "shrink-0 p-1 line-b";

/** A popover holding a form or text, not a list: the menu box with room. */
export const popoverContentClass =
  "z-50 w-side-list rounded-card line-box bg-frame p-3 text-normal text-fg shadow-menu outline-none";
