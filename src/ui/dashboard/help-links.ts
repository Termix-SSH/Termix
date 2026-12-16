import { useTranslation } from "react-i18next";
import { docsUrl } from "@/lib/docs";
import { openBugReport } from "@/features/classic-layout/report-bug";

const openUrl = (href: string) => () =>
  window.open(href, "_blank", "noreferrer");

/** The links in the dashboard's help menu. */
export function useHelpLinks() {
  const { t } = useTranslation();
  return [
    {
      label: t("dashboard.github"),
      open: openUrl("https://github.com/Termix-SSH/Termix"),
    },
    {
      label: t("dashboard.reportBug"),
      open: openBugReport,
    },
    {
      label: t("dashboard.discord"),
      open: openUrl("https://discord.com/invite/jVQGdvHDrf"),
    },
    { label: t("dashboard.docs"), open: openUrl(docsUrl()) },
    {
      label: t("dashboard.donate"),
      open: openUrl("https://donate.termix.site/"),
    },
  ];
}
