import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { LogOut } from "lucide-react";
import { Button } from "@/components/button";
import { AuthEnrollmentSections } from "@/sidebar/AuthEnrollmentSections";
import { needsSecondFactorSetup } from "./second-factor-setup";

const POLL_MS = 5_000;

/**
 * Shown instead of the app when an admin requires two-step login and this
 * account has no second factor yet. Setting one up lifts the restriction on
 * the server, so the screen watches for that and then opens the app.
 */
export function SecondFactorSetup({
  onDone,
  onLogout,
}: {
  onDone: () => void;
  onLogout: () => void;
}) {
  const { t } = useTranslation();

  useEffect(() => {
    let live = true;
    const timer = window.setInterval(() => {
      void needsSecondFactorSetup().then((still) => {
        if (live && !still) onDone();
      });
    }, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [onDone]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="second-factor-setup-title"
      className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-background p-4"
    >
      <div className="mt-[10vh] flex w-full max-w-lg flex-col gap-4 border border-border bg-card p-6">
        <h2 id="second-factor-setup-title" className="text-lg font-semibold">
          {t("auth.factorSetup.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("auth.factorSetup.body")}
        </p>
        <AuthEnrollmentSections factorsOnly />
        <div className="flex justify-end">
          <Button variant="outline" onClick={onLogout}>
            <LogOut className="size-4" />
            {t("auth.factorSetup.signOut")}
          </Button>
        </div>
      </div>
    </div>
  );
}
