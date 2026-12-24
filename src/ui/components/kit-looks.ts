/**
 * Named lines and fills for screens that place their own boxes instead of a
 * Pane, Card or row part. Each one draws only the token line, the token
 * colors and the float shadow, so screens never write a border, ring or
 * background class themselves. Widths are always the one line width.
 */
export const kit = {
  lineTop: "line-t",
  lineBottom: "line-b",
  lineStart: "line-s",
  lineEnd: "line-e",
  lineBox: "line-box",
  /** Only the color, for a box whose sides are set elsewhere. */
  lineColor: "border-line",
  /** A line between each child. */
  linesBetween: "divide-y divide-line",
  /** Lines between rows on a phone and between columns on a wide window. */
  linesBetweenWide: "divide-y divide-line lg:divide-x lg:divide-y-0",
  lineEndWide: "lg:line-e",
  /** A line after each shown tab bar button. */
  shownBarLineEnd: "[&>[data-bar-shown]]:line-e",
  linesBetweenX: "divide-x divide-line",
  noLineLast: "last:border-b-0",
  noLineTop: "border-t-0",
  noLineBottom: "border-b-0",
  /** A place to drop or add something. */
  dropBox: "border border-dashed border-line",
  /** The chosen box in a set. */
  pickedBox: "border border-accent",
  pickedStart: "border-s border-accent",
  pickedBottom: "tab-mark",
  /** The accent along the top of the one in front, like the active bar tab. */
  pickedTop: "tab-mark-top",
  pickedColor: "border-accent",
  errorBox: "border border-error",
  errorBottom: "border-b border-error",
  errorColor: "border-error",
  errorFocus:
    "border-error focus-visible:border-error focus-visible:ring-1 focus-visible:ring-error",
  focusBox: "border border-focus",
  /** Menus, popovers and other floats. */
  float: "line-box bg-frame shadow-menu",
  floatShadow: "shadow-menu",
  dialogShadow: "shadow-dialog",
  focusRing: "outline-none focus-visible:ring-1 focus-visible:ring-focus",
  focusLine: "focus-visible:border-focus",
  /** A drag handle that has the focus. */
  focusFillOn: "focus-visible:bg-focus",
  handleFocusAccent: "group-focus-visible/handle:bg-accent",
  /** The current cell of a grid, only while the keyboard is in use. */
  gridActive:
    "[[role=grid]:focus-visible_&]:outline-2 [[role=grid]:focus-visible_&]:-outline-offset-2 [[role=grid]:focus-visible_&]:outline-focus",
  /** A ring that stays on, for the item keyboard focus sits on. */
  ringFocus: "ring-1 ring-focus",
  ringPicked: "ring-1 ring-accent",
  ringError: "ring-1 ring-error",
  content: "bg-content",
  field: "bg-field",
  frame: "bg-frame",
  hoverFill: "bg-hover",
  /** Open folder bars and striped rows, so hover still stands out. */
  groupFill: "bg-group",
  selected: "bg-selected",
  accentFill: "bg-accent",
  lineFill: "bg-line",
  dimFill: "bg-fg-dim",
  okFill: "bg-ok",
  warnFill: "bg-warn",
  errorFill: "bg-error",
  focusFill: "bg-focus",
  overlay: "bg-overlay",
  hover: "hover:bg-hover",
  hoverSelected: "hover:bg-selected",
  hoverContent: "hover:bg-content",
  hoverAccent: "hover:bg-accent",
  hoverPicked: "hover:border-accent",
  hoverFocusLine: "hover:border-focus",
  focusHover: "focus-visible:bg-hover",
  openHover: "data-[state=open]:bg-hover",
  pressedSelected: "aria-pressed:bg-selected",
  checkedSelected:
    "data-[state=checked]:bg-selected data-[state=checked]:border-accent",
  groupHoverAccent: "group-hover:bg-accent",
  handleHoverAccent: "group-hover/handle:bg-accent",
  ariaSelectedHover: "aria-selected:bg-hover",
  dataSelected: "data-selected:bg-selected",
} as const;
