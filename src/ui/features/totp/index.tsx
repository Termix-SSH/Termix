import { lazyPart } from "@/lib/lazy-part";
import type { TermixApp } from "@/app-api";

// Screens load when first drawn.
const TotpEnrollment = lazyPart(() =>
  import("./TotpEnrollment").then((m) => m.TotpEnrollment),
);

export function activate(app: TermixApp): void {
  app.registerSecondFactorUI({
    id: "totp",
    titleKey: "title",
    enrollment: TotpEnrollment,
  });
}
