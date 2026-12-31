import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { SkipLink } from "@/components/skip-link";
import { watchLeaveKey } from "../leave-key";
import { CONTENT_ID, SIDEBAR_ID } from "./ids";

export { CONTENT_ID, SIDEBAR_ID };

/**
 * The first focus stops of the page, seen only while focused. A terminal keeps
 * Tab to itself, so these never take a key from one.
 */
export function SkipLinks({ sidebar }: { sidebar: boolean }) {
  const { t } = useTranslation();
  useEffect(() => watchLeaveKey(t), [t]);
  return (
    <>
      <SkipLink target={CONTENT_ID} label={t("frame.skipToContent")} />
      {sidebar && (
        <SkipLink target={SIDEBAR_ID} label={t("frame.skipToSidebar")} />
      )}
    </>
  );
}
