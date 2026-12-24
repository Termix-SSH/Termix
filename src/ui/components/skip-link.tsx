/** A link seen only while focused, that moves focus to the element named. */
export function SkipLink({ target, label }: { target: string; label: string }) {
  return (
    <a
      href={`#${target}`}
      onClick={(event) => {
        // The address stays as it is, only focus moves.
        event.preventDefault();
        document.getElementById(target)?.focus();
      }}
      className="sr-only rounded-control focus:not-sr-only focus:fixed focus:inset-s-2 focus:top-2 focus:z-50 focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-fg"
    >
      {label}
    </a>
  );
}
