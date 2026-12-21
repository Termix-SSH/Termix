import { lazyPart } from "@/lib/lazy-part";
import type { TermixApp } from "@/app-api";
import { setKeySteps, type KeySteps } from "./webauthn-api";

// Screens load when first drawn.
const PasskeyEnrollment = lazyPart(() =>
  import("./PasskeyEnrollment").then((m) => m.PasskeyEnrollment),
);
const SecurityKeyEnrollment = lazyPart(() =>
  import("./SecurityKeyEnrollment").then((m) => m.SecurityKeyEnrollment),
);

// Termix draws the sign in button and the security key step itself and runs
// the browser prompts; these screens only manage the person's keys.
export function activate(app: TermixApp): void {
  setKeySteps((app as { auth?: KeySteps }).auth ?? null);
  app.onDispose(() => setKeySteps(null));
  app.registerLoginMethod({
    id: "passkey",
    titleKey: "title",
    enrollment: PasskeyEnrollment,
  });
  app.registerSecondFactorUI({
    id: "security-key",
    titleKey: "securityKey.title",
    enrollment: SecurityKeyEnrollment,
  });
}
