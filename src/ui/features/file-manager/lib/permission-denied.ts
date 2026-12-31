/** Whether the server refused because the login may not do this. */
export function isPermissionDenied(error: unknown): boolean {
  const { response } = (error ?? {}) as {
    response?: { status?: number; data?: { error?: string } };
  };
  return (
    response?.status === 403 ||
    !!response?.data?.error?.toLowerCase().includes("permission denied")
  );
}
