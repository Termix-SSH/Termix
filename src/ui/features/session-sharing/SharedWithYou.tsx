import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { PeopleIcon } from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { runVisibleInterval } from "@/lib/visible-interval";
import type { IncomingShare } from "@/types/session-sharing/api";
import { listIncoming } from "./sharing-api";
import { useSharing } from "./sharing-store";

const LOOK_MS = 20_000;

/** Live sessions other people shared with this account, on the Hosts page. */
export function SharedWithYou({
  onOpen,
}: {
  onOpen: (share: IncomingShare) => void;
}) {
  const { t } = useTranslation();
  const { allowed } = useSharing();
  const [shares, setShares] = useState<IncomingShare[]>([]);
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    const look = () =>
      void listIncoming().then(
        (list) => live && setShares(list),
        () => {},
      );
    look();
    const stop = runVisibleInterval(look, LOOK_MS);
    return () => {
      live = false;
      stop();
    };
  }, [allowed]);
  if (!allowed || shares.length === 0) return null;
  return (
    <List
      fill
      endLine
      label={t("features.session-sharing.sharedWithYou")}
      className="max-h-list flex-none"
    >
      {shares.map((share) => (
        <ListRow
          key={share.shareId}
          icon={<PeopleIcon />}
          title={share.hostName}
          detail={[
            t("features.session-sharing.sharedBy", {
              username: share.sharedByUsername,
            }),
            t(`features.session-sharing.level.${share.permissionLevel}`),
          ].join(" | ")}
          onOpen={() => onOpen(share)}
          actions={
            <Button size="sm" onClick={() => onOpen(share)}>
              {t("features.session-sharing.open")}
            </Button>
          }
        />
      ))}
    </List>
  );
}
