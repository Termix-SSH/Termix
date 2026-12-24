import "@/i18n/parts/credentials";
import "@/i18n/parts/credential-checks";
import "@/i18n/parts/login-change";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  getLoginChangePlan,
  getLoginChanges,
  type LoginChange,
  type LoginChangePlan,
} from "@/api/login-change-api";
import { LoadingState } from "@/components/loading-state";
import { SubPage } from "@/components/sub-page";
import { ChangeProgress } from "./ChangeProgress";
import { ChangeSetup } from "./ChangeSetup";

/**
 * Changes the password or key of a credential on the hosts that use it. Opened
 * from a credential, or from the job of a change that was started before.
 */
export function LoginChangePage({
  credentialId,
  changeId: startId,
  onBack,
}: {
  credentialId?: number;
  changeId?: string;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [changeId, setChangeId] = useState(startId ?? null);
  const [plan, setPlan] = useState<LoginChangePlan | null>(null);
  const [last, setLast] = useState<LoginChange | null>(null);

  useEffect(() => {
    if (changeId || !credentialId) return;
    let live = true;
    Promise.all([getLoginChangePlan(credentialId), getLoginChanges()])
      .then(([next, changes]) => {
        if (!live) return;
        if (next.changeId) return setChangeId(next.changeId);
        setLast(
          changes.find((change) => change.credentialId === credentialId) ??
            null,
        );
        setPlan(next);
      })
      .catch(() => {
        if (!live) return;
        toast.error(t("loginChange.loadFailed"));
        onBack();
      });
    return () => {
      live = false;
    };
    // onBack is a new function on every render of the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeId, credentialId, t]);

  if (changeId) return <ChangeProgress id={changeId} onBack={onBack} />;
  if (!plan) {
    return (
      <SubPage onBack={onBack} title={t("credentials.changeOnHosts")}>
        <LoadingState />
      </SubPage>
    );
  }
  return (
    <ChangeSetup
      first={plan}
      onLast={last ? () => setChangeId(last.id) : undefined}
      onStarted={setChangeId}
      onBack={onBack}
    />
  );
}
