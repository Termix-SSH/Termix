import "@/i18n/parts/terminal-look";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { useSettings, useTranslation } from "@/app-api";
import { desktopBridge } from "@/lib/desktop-bridge";
import { readUserSettings } from "../../../../../types/ssh-terminal/terminal-settings";

/** Set once the desktop app has asked, so it asks only once. */
const ASKED = "termix-screen-reader-asked";

function asked(): boolean {
  try {
    return localStorage.getItem(ASKED) === "true";
  } catch {
    return true;
  }
}

/**
 * Offers screen reader mode where it may be wanted: a button only a screen
 * reader or the keyboard finds, and in the desktop app a message when the
 * system reports one running.
 */
export function ScreenReaderOffer() {
  const { t } = useTranslation();
  const settings = useSettings("user");
  const off = !readUserSettings(settings.values).screenReaderMode;
  const ready = settings.loaded && off;
  const turnOn = useRef(() => {});
  turnOn.current = () => {
    void settings
      .save({ screenReaderMode: true })
      .then(() => toast.success(t("terminalLook.screenReaderOn")))
      .catch(() => toast.error(t("terminalLook.screenReaderFailed")));
  };

  useEffect(() => {
    const running = desktopBridge()?.isScreenReaderActive;
    if (!ready || !running || asked()) return;
    let active = true;
    void running()
      .then((found) => {
        if (!active || !found || asked()) return;
        localStorage.setItem(ASKED, "true");
        toast(t("terminalLook.screenReaderFound"), {
          id: ASKED,
          duration: Infinity,
          closeButton: true,
          action: {
            label: t("terminalLook.screenReaderTurnOn"),
            onClick: () => turnOn.current(),
          },
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [ready, t]);

  if (!ready) return null;
  return (
    <div className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:inset-s-2 focus-within:top-2 focus-within:z-20">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => turnOn.current()}
      >
        {t("terminalLook.screenReaderOffer")}
      </Button>
    </div>
  );
}
