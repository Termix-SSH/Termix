const SECRET_KEY = /pass|secret|token|private|credential|cookie|apikey|^key$/i;

/** A plain copy of tab data with anything that looks like a secret left out. */
export function withoutSecrets(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!data) return undefined;
  try {
    return JSON.parse(
      JSON.stringify(data, (key, value: unknown) =>
        SECRET_KEY.test(key) ? undefined : value,
      ),
    ) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}
