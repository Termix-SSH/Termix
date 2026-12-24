import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { PeopleIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { SessionMark } from "@/shell/frame/SessionMark";
import {
  canShare,
  closeShareDialog,
  loadSharing,
  openShareDialog,
  useSharing,
  type ShareTarget,
} from "./sharing-store";

const ShareDialog = lazyPart(() =>
  import("./ShareDialog").then((m) => m.ShareDialog),
);

/**
 * Sits in every session that could be shared: says who is watching, and
 * holds the Share dialog its toolbar and menu open.
 */
export function SessionSharing({
  target,
  host,
  tabId,
  barHidden,
  leaveFullscreen,
}: {
  target: ShareTarget | null;
  host: object | null | undefined;
  tabId?: string;
  barHidden?: boolean;
  /** A dialog can't be seen over a session in full screen. */
  leaveFullscreen?: () => void;
}) {
  const { t } = useTranslation();
  const { allowed, shares, dialogFor } = useSharing();
  const hasTarget = !!target;
  useEffect(() => {
    if (allowed && hasTarget) void loadSharing();
  }, [allowed, hasTarget]);
  const open = !!target && dialogFor === target.sessionId;
  useEffect(() => {
    if (open && barHidden) leaveFullscreen?.();
  }, [open, barHidden, leaveFullscreen]);

  if (!canShare(target, host)) return null;
  const own = shares.filter((share) => share.sessionId === target.sessionId);
  const watching = own.reduce((sum, share) => sum + share.watching, 0);
  return (
    <>
      {own.length > 0 && (
        <SessionMark
          tabId={tabId}
          barHidden={barHidden}
          below
          mark={<PeopleIcon />}
          text={t("features.session-sharing.watching", { count: watching })}
          onClick={() => openShareDialog(target.sessionId)}
        />
      )}
      {open && (
        <ShareDialog
          target={target}
          shares={own}
          tabId={tabId}
          onClose={closeShareDialog}
        />
      )}
    </>
  );
}
