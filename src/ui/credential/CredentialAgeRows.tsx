import { formatDate } from "@/lib/format";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { Choice } from "@/hosts/editor/fields";
import { REMINDER_DAYS, reminderDueAt } from "@/types/credential-health";
import type { Credential } from "@/types/ui-types";
import type { Attention } from "./credential-attention";
import { certificateOf } from "./credential-attention";
import { AttentionBadges } from "./CredentialState";
import { useSecretAge } from "@/credential/use-secret-age";

/** What is wrong with the credential, said in full. */
export function CredentialWarnings({ items }: { items: Attention[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <FormRow label={t("credentialChecks.needsAttention")}>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.id} className="flex flex-col items-start gap-1">
            <AttentionBadges items={[item]} />
            <span className="text-small text-fg-dim">
              {t(item.hintKey, { count: item.count ?? 0 })}
            </span>
          </li>
        ))}
      </ul>
    </FormRow>
  );
}

/**
 * When the secret last changed and when to be reminded. A certificate has its
 * own end date, so it shows that and takes no reminder.
 */
export function CredentialAgeRows({
  saved,
  certificate,
  reminder,
  reminderDate,
  onReminder,
  onReminderDate,
}: {
  /** The credential as saved, or null for a new one. */
  saved: Credential | null;
  /** The certificate as the form holds it now. */
  certificate: string;
  reminder: string;
  reminderDate: string;
  onReminder: (value: string) => void;
  onReminderDate: (value: string) => void;
}) {
  const { t } = useTranslation();
  const dateId = useId();
  const secretAge = useSecretAge();
  const probe: Credential = {
    ...(saved ?? { id: "", name: "", username: "" }),
    type: "key",
    certPublicKey: certificate,
  };

  if (certificateOf(probe)) {
    return (
      <FormRow label={t("credentialChecks.certificateEndLabel")}>
        <span className="text-normal">{secretAge(probe)}</span>
      </FormRow>
    );
  }

  const due =
    reminder === "none"
      ? null
      : reminderDueAt({
          secretChangedAt: saved?.secretChangedAt,
          createdAt: saved?.createdAt ?? new Date().toISOString(),
          secretReminder: reminder === "date" ? reminderDate : reminder,
        });

  return (
    <>
      {saved && (
        <FormRow label={t("credentialChecks.secretChanged")}>
          <span className="text-normal">
            {secretAge({ ...saved, certPublicKey: undefined })}
          </span>
        </FormRow>
      )}
      <FormRow
        label={t("credentialChecks.reminder")}
        hint={
          due
            ? t("credentialChecks.nextReminder", {
                date: formatDate(due),
              })
            : t("credentialChecks.reminderHint")
        }
      >
        <Choice
          label={t("credentialChecks.reminder")}
          value={reminder}
          onChange={onReminder}
          options={[
            { value: "none", label: t("credentialChecks.reminderNone") },
            ...REMINDER_DAYS.map((days) => ({
              value: days,
              label: t("credentialChecks.reminderDays", {
                count: Number(days),
              }),
            })),
            { value: "date", label: t("credentialChecks.reminderDate") },
          ]}
        />
      </FormRow>
      {reminder === "date" && (
        <FormRow
          label={t("credentialChecks.reminderDateLabel")}
          htmlFor={dateId}
        >
          <Input
            id={dateId}
            type="date"
            value={reminderDate}
            onChange={(event) => onReminderDate(event.target.value)}
          />
        </FormRow>
      )}
    </>
  );
}
