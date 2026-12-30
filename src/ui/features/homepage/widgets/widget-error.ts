/** The text for a failed request, naming a private address when that is why. */
export function widgetErrorKey(failure: unknown, fallback: string): string {
  const { response } = (failure ?? {}) as {
    response?: { data?: { code?: unknown } };
  };
  return response?.data?.code === "private_address"
    ? "homepage.privateAddressError"
    : fallback;
}
