import type { TermixApp } from "@/app-api";
import { TotpEnrollment } from "./TotpEnrollment";

export function activate(app: TermixApp): void {
  app.registerSecondFactorUI({
    id: "totp",
    titleKey: "title",
    enrollment: TotpEnrollment,
  });
}
