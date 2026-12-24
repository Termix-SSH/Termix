import { timeAgo } from "@/lib/format";
import { useTabs, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { LinkExternalIcon } from "@/components/icons";
import { InlineView } from "@/components/surface/surface-scope";
import {
  ANNOUNCEMENT_SOURCE,
  type AlertItem,
} from "../../../types/alerts/types.js";
import { ActionButtons } from "./actions";
import { itemActions } from "@/features/alerts/announcement-item";
import { useSourceLabel } from "./format";
import { useAlertOpener } from "./open-alert";
import { Markdown } from "./markdown";
import { SeverityIcon } from "./severity";

/** One alert in full: its text, its buttons and where it went. */
export function AlertDetail({
  item,
  onClose,
  onDelete,
}: {
  item: AlertItem;
  onClose: () => void;
  onDelete: () => void;
}) {
  const { t, language } = useTranslation();
  const sourceLabel = useSourceLabel();
  const opener = useAlertOpener();
  const tabs = useTabs();
  const openPage = opener(item);
  const actions = itemActions(item);
  const failed = (item.deliveries ?? []).filter((entry) => !entry.ok);
  const linkText =
    typeof item.context?.actionText === "string"
      ? item.context.actionText
      : t("inbox.openLink");

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={item.title}
      icon={<SeverityIcon severity={item.severity} />}
      footer={
        <div className="flex w-full items-center gap-2">
          <Button variant="ghost" className="text-error" onClick={onDelete}>
            {t("inbox.delete")}
          </Button>
          <span className="flex-1" />
          {openPage && (
            <Button
              onClick={() => {
                openPage();
                onClose();
              }}
            >
              {linkText}
            </Button>
          )}
          <Button onClick={onClose}>{t("inbox.close")}</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-normal">
          <dt className="text-fg-dim">{t("history.source")}</dt>
          <dd className="min-w-0 truncate">{sourceLabel(item.source)}</dd>
          <dt className="text-fg-dim">{t("history.time")}</dt>
          <dd className="min-w-0 truncate">
            {timeAgo(item.createdAt, language)}
          </dd>
        </dl>
        {item.muted && <p className="text-fg-dim">{t("inbox.muted")}</p>}
        {item.body &&
          (item.source === ANNOUNCEMENT_SOURCE ? (
            <Markdown text={item.body} className="text-normal" />
          ) : (
            <p className="whitespace-pre-wrap break-words text-normal">
              {item.body}
            </p>
          ))}
        {actions && actions.length > 0 && (
          <ActionButtons
            actions={actions}
            openTab={tabs.openSingletonTab}
            onAction={onClose}
          />
        )}
        {item.link?.url && !actions && (
          <a
            href={item.link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 self-start text-link hover:underline"
          >
            {linkText}
            <LinkExternalIcon className="size-icon" />
          </a>
        )}
        {failed.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-error">
              {t("inbox.deliveryFailed", { count: failed.length })}
            </span>
            {failed.map((entry, index) => (
              <span key={index} className="text-small text-fg-dim">
                {entry.name}
                {entry.error ? `: ${entry.error}` : ""}
              </span>
            ))}
          </div>
        )}
      </div>
    </InlineView>
  );
}
