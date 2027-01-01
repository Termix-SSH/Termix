import { useTranslation } from "react-i18next";
import { DataSlot } from "@/components/data-view/DataSlot";
import { KeyIcon, LockIcon } from "@/components/icons";
import { useIsMobile } from "@/hooks/use-mobile";
import type { Credential } from "@/types/ui-types";
import { AttentionBadges } from "./CredentialState";
import type { attentionOf } from "./credential-attention";
import { kindOf } from "./credential-columns";

export type Attention = ReturnType<typeof attentionOf>;

/** The name, and on a phone the rest of the row under it. */
export function NameCell({
  item,
  used,
  attention,
}: {
  item: Credential;
  used: number;
  attention: Attention;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  return (
    <div className="flex min-w-0 items-center gap-2">
      {item.type === "key" ? (
        <KeyIcon className="size-icon shrink-0" />
      ) : (
        <LockIcon className="size-icon shrink-0" />
      )}
      {mobile ? (
        <div className="min-w-0 flex-1">
          <div className="truncate">{item.name}</div>
          {/* The row has two lines. A warning says more than the kind, which
              the icon shows anyway. */}
          <div className="flex min-w-0 gap-2 overflow-hidden text-small text-fg-dim">
            {!attention.length && (
              <span className="min-w-0 truncate">
                {t(`credentials.kind.${kindOf(item)}`)}
              </span>
            )}
            {item.username && (
              <span className="min-w-0 truncate font-mono">
                {item.username}
              </span>
            )}
            <span className="shrink-0">
              {t("credentials.hostCount", {
                count: used,
              })}
            </span>
            <span className="flex shrink-0 gap-2">
              <AttentionBadges items={attention} plain />
            </span>
          </div>
        </div>
      ) : (
        <span className="min-w-0 truncate">{item.name}</span>
      )}
      {!mobile && !!item.tags?.length && (
        <span className="min-w-0 truncate text-small text-fg-dim">
          {item.tags.join(", ")}
        </span>
      )}
      {item.isShared && (
        <span
          className="shrink-0 text-small text-fg-dim"
          title={t("credentials.sharedBy", {
            owner: item.ownerUsername ?? "",
          })}
        >
          {t("credentials.sharedBadge")}
        </span>
      )}
      <DataSlot
        slotId="credentials.badges"
        rowKey={item.id}
        context={{ credentialId: Number(item.id) }}
      />
    </div>
  );
}
