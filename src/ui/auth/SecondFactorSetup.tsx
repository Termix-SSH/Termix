import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SignOutIcon } from "@/components/icons";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { Button } from "@/components/button";
import { AuthEnrollmentSections } from "@/sidebar/AuthEnrollmentSections";
import { runVisibleInterval } from "@/lib/visible-interval";
import { needsSecondFactorSetup } from "./second-factor-setup";

import { kit } from "@/components/kit-looks";
const POLL_MS = 5_000;

/**
 * Shown instead of the app when an admin requires two-step login and this
 * account has no second factor yet. Setting one up lifts the restriction on
 * the server, so the screen lets the user save their recovery codes before continuing.
 */
export function SecondFactorSetup({
  onDone,
  onLogout,
}: {
  onDone: () => void;
  onLogout: () => void;
}) {
  const { t } = useTranslation();

  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (ready) return;
    let live = true;
    const stop = runVisibleInterval(() => {
      void needsSecondFactorSetup(true).then((still) => {
        if (live && !still) setReady(true);
      });
    }, POLL_MS);
    return () => {
      live = false;
      stop();
    };
  }, [ready]);

  return (
    <main
      aria-labelledby="second-factor-setup-title"
      className={`fixed inset-0 z-30 flex text-fg ${kit.content}`}
    >
      <ShortFormLayout
        header={
          <header className="flex flex-col gap-1">
            <h1
              id="second-factor-setup-title"
              className="text-title font-strong"
            >
              {t("auth.factorSetup.title")}
            </h1>
            <p className="text-normal text-fg-dim">
              {t("auth.factorSetup.body")}
            </p>
          </header>
        }
        footer={
          <>
            <Button variant="ghost" className="me-auto" onClick={onLogout}>
              <SignOutIcon />
              {t("auth.factorSetup.signOut")}
            </Button>
            {ready && (
              <Button variant="primary" onClick={onDone}>
                {t("common.continue")}
              </Button>
            )}
          </>
        }
      >
        <AuthEnrollmentSections factorsOnly />
      </ShortFormLayout>
    </main>
  );
}
