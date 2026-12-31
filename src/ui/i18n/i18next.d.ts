import "i18next";

// Keys are plain strings here (no typed resources), so i18next 27's variable
// check can't see any variables. It would only refuse t where a helper takes
// (key: string) => string.
declare module "i18next" {
  interface CustomTypeOptions {
    strictInterpolationChecks: false;
  }
}
