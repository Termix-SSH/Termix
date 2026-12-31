/**
 * The Termix mark: the T with the prompt and cursor, same shapes since 2.0.
 * scripts/generate-icons.mjs draws every logo file from it, and the app
 * draws the sidebar logo and the favicon from it in the chosen accent.
 * No imports, so the icon script can load it straight from Node.
 */
export function brandMarkSvg({
  bg,
  accent,
  radius = 225,
}: {
  bg: string;
  accent: string;
  /** Corner radius on the 1024 grid; 0 for the square app icons. */
  radius?: number;
}): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect width="1024" height="1024"${radius ? ` rx="${radius}"` : ""} fill="${bg}"/>
  <rect x="227" y="244" width="570" height="92" rx="46" fill="#ffffff"/>
  <path d="M474 336H550V786A38 38 0 0 1 474 786V572.2L542 545V447L474 419.8ZM498 647.5V761.5H550V647.5Z" fill="#ffffff" fill-rule="evenodd"/>
  <path d="M306 387.2L510 468.8V523.2L306 604.8V547.5L435.5 496L306 444.5Z" fill="${accent}"/>
  <rect x="530.5" y="679.5" width="213" height="50" fill="${accent}"/>
</svg>
`;
}

/** The rounded mark as an image URL, for an img or a favicon link. */
export function brandMarkUrl(bg: string, accent: string): string {
  return `data:image/svg+xml,${encodeURIComponent(brandMarkSvg({ bg, accent }))}`;
}
