import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

const ERROR_TOAST = "login-error";
const ENDED_TOAST = "session-ended";

/**
 * Shown as toasts: the session that ended, a notice like a reset password, and
 * the last error.
 */
export function LoginToasts({
  sessionEnded,
  notice,
  error,
}: {
  sessionEnded: boolean;
  notice: string | null;
  error: string | null;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    if (sessionEnded) {
      // What the pages said on the way out is the same news.
      toast.dismiss();
      toast.info(t("errors.sessionExpiredLogin"), { id: ENDED_TOAST });
    }
  }, [sessionEnded, t]);
  useEffect(() => {
    if (notice) toast.success(notice, { id: "login-notice" });
  }, [notice]);
  useEffect(() => {
    if (!error) {
      toast.dismiss(ERROR_TOAST);
      return;
    }
    toast.dismiss(ENDED_TOAST);
    // Waiting for an admin is no mistake to fix, so it stays to be read.
    const waits = error === t("auth.accountPending");
    toast.error(error, {
      id: ERROR_TOAST,
      ...(waits && { duration: Infinity }),
    });
  }, [error, t]);
  return null;
}
