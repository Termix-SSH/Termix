import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import {
  useCurrentUser,
  usePluginApi,
  useSettings,
  useTabs,
  useTranslation,
} from "@/app-api";
import { itemDisplay } from "@/features/alerts/announcement-item";
import { lazyPart } from "@/lib/lazy-part";
import { createAlertsApi } from "./api";
import { shouldPopUp, type PopupLevel } from "./popups";
import type { AlertsStore } from "./store";

const AnnouncementCard = lazyPart(() =>
  import("./AnnouncementCard").then((m) => m.AnnouncementCard),
);

/** Pops up alerts as they arrive, as far as the user's setting allows. */
export function AlertToaster({
  store,
  viewId,
}: {
  store: AlertsStore;
  viewId: string;
}) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const client = usePluginApi();
  const api = useMemo(() => createAlertsApi(client), [client]);
  const { values } = useSettings("user");
  const me = useCurrentUser()?.userId;
  const level = useRef<PopupLevel>("warning");
  level.current = (values.popups as PopupLevel | undefined) ?? "warning";

  useEffect(
    () =>
      store.onItem((item, isNew) => {
        if (!isNew || level.current === "off") return;
        // Muted ones are filed quietly, and a read one was seen elsewhere.
        if (item.muted || item.readAt) return;
        if (itemDisplay(item) === "popup") {
          const markRead = () => {
            void api.setRead([item.id], true).catch(() => {});
          };
          toast.custom(
            (id) => (
              <AnnouncementCard
                item={item}
                labels={{
                  close: t("inbox.close"),
                  view: t("inbox.viewInInbox"),
                }}
                openTab={tabs.openSingletonTab}
                onClose={() => {
                  markRead();
                  toast.dismiss(id);
                }}
                onView={() => {
                  toast.dismiss(id);
                  tabs.openRailView(viewId);
                }}
              />
            ),
            { id: `alert-${item.id}`, duration: Infinity },
          );
          return;
        }
        // An admin who just made this change saw it happen.
        if (me && item.context?.sourceId === me) return;
        if (!shouldPopUp(item, level.current)) return;
        const show =
          item.severity === "critical"
            ? toast.error
            : item.severity === "warning"
              ? toast.warning
              : item.severity === "success"
                ? toast.success
                : toast.info;
        show(item.title, {
          description: item.body ? item.body.slice(0, 200) : undefined,
          action: {
            label: t("inbox.view"),
            onClick: () => tabs.openRailView(viewId),
          },
        });
      }),
    [api, me, store, t, tabs, viewId],
  );

  return null;
}
