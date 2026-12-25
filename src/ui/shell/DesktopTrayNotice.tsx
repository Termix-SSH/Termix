import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { desktopBridge } from "@/lib/desktop-bridge";

/**
 * Desktop only: hands the main process the translated text it shows the
 * first time closing the window leaves the app in the tray.
 */
export function DesktopTrayNotice() {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    desktopBridge()?.setTrayNoticeText?.({
      title: t("desktopTray.noticeTitle"),
      body: t("desktopTray.noticeBody"),
    });
  }, [t, i18n.language]);

  return null;
}
