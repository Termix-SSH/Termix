import { useTranslation } from "react-i18next";
import { SkipLink } from "@/components/skip-link";

export const CONTENT_ID = "termix-content";
export const SIDEBAR_ID = "termix-sidebar";

/**
 * The first focus stops of the page, seen only while focused. A terminal keeps
 * Tab to itself, so these never take a key from one.
 */
export function SkipLinks({ sidebar }: { sidebar: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <SkipLink target={CONTENT_ID} label={t("frame.skipToContent")} />
      {sidebar && (
        <SkipLink target={SIDEBAR_ID} label={t("frame.skipToSidebar")} />
      )}
    </>
  );
}
