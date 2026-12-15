/** A guest's tokens in the query are the only ones the socket takes. */
export function guestQuery(query: string): string | null {
  const params = new URLSearchParams(query.replace(/^\?/, ""));
  const out = new URLSearchParams();
  for (const name of ["shareToken", "roomGuestToken"]) {
    const value = params.get(name);
    if (value) out.set(name, value);
  }
  return out.size > 0 ? out.toString() : null;
}
