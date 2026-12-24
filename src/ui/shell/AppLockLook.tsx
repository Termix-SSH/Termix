import "@/i18n/parts/app-lock";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { desktopBridge } from "@/lib/desktop-bridge";
import { tokenColor } from "@/theme/token-color";
import type { DesktopLockLook } from "@/types/desktop-bridge";
import { toHexColor } from "./TitleBar";

const COLORS: Record<keyof DesktopLockLook["colors"], string> = {
  background: "content",
  field: "field",
  text: "fg",
  muted: "fg-dim",
  line: "line",
  button: "hover",
  primary: "primary",
  primaryText: "primary-fg",
  focus: "focus",
  danger: "error",
};

const TEXTS = [
  "title",
  "intro",
  "pin",
  "unlock",
  "wrong",
  "wait",
  "touchId",
  "touchIdReason",
  "touchIdFailed",
  "hello",
  "helloFailed",
  "forgot",
  "startOverTitle",
  "startOverText",
  "startOver",
  "startOverFailed",
  "cancel",
  "broken",
] as const satisfies readonly (keyof DesktopLockLook["texts"])[];

/**
 * Desktop only: hands main the words and the theme colors of the lock window,
 * which has none of this page in it.
 */
export default function AppLockLook() {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    const send = () => {
      const texts = Object.fromEntries(
        TEXTS.map((key) => [
          key,
          t(`appLock.screen.${key}`, { time: "{time}" }),
        ]),
      ) as DesktopLockLook["texts"];
      const colors = Object.fromEntries(
        Object.entries(COLORS).map(([key, token]) => [
          key,
          toHexColor(tokenColor(token)),
        ]),
      ) as DesktopLockLook["colors"];
      desktopBridge()?.appLock?.setLook({ texts, colors, lang: i18n.language });
    };
    send();
    const observer = new MutationObserver(send);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    return () => observer.disconnect();
  }, [t, i18n.language]);

  return null;
}
