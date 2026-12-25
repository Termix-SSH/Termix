type Values = Record<string, unknown>;
type Form = { pluginSettings?: unknown };

const bagOf = (form: Form | null | undefined) =>
  (form?.pluginSettings ?? {}) as Record<string, Values | undefined>;

/** One feature's settings on a host or on the host editor's form. */
export function featureSettings(
  form: Form | null | undefined,
  featureId: string,
): Values {
  return bagOf(form)[featureId] ?? {};
}

/** For the editor's updateForm: changes some of one feature's settings. */
export function patchFeatureSettings(
  featureId: string,
  patch: Values | ((now: Values) => Values),
) {
  return (form: Form): { pluginSettings: Record<string, Values> } => {
    const now = featureSettings(form, featureId);
    return {
      pluginSettings: {
        ...(bagOf(form) as Record<string, Values>),
        [featureId]: {
          ...now,
          ...(typeof patch === "function" ? patch(now) : patch),
        },
      },
    };
  };
}
