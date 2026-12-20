import { useTabs, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { LinkExternalIcon } from "@/components/icons";
import { InlineView } from "@/components/surface/surface-scope";
import { FormRow } from "@/components/form-row";
import {
  ANNOUNCEMENT_SOURCE,
  type AlertItem,
} from "../../../types/alerts/types.js";
import { ActionButtons, itemActions } from "./actions";
import { sourceLabel, timeAgo } from "./format";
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
  const tabs = useTabs();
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
          {item.link?.tab && (
            <Button
              onClick={() => {
                tabs.openSingletonTab(item.link!.tab!);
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
        <FormRow label={t("history.source")}>
          <span className="flex min-h-control items-center">
            {sourceLabel(item.source, t)}
          </span>
        </FormRow>
        <FormRow label={t("history.time")}>
          <span className="flex min-h-control items-center">
            {timeAgo(item.createdAt, language)}
          </span>
        </FormRow>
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
