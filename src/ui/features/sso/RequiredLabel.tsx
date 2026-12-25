/** A field's label with the mark that says it must be filled in. */
export function RequiredLabel({ children }: { children: string }) {
  return (
    <>
      {children}
      <span className="ms-1 text-link">*</span>
    </>
  );
}
