import { formatDateTime } from "@/lib/format";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  approveAdminHold,
  cancelAdminHold,
  getAdminHoldSettings,
  getAdminHolds,
  isAdminHoldTicket,
  setAdminHoldMinutes,
  type AdminHold,
  type AdminHoldSettings,
} from "@/api/user-management-api";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Block, FactsRow, Muted, SettingRow } from "../parts";

const MAX_MINUTES = 7 * 24 * 60;

/** The server writes it to fit inside a sentence. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Changes by other admins that wait before they apply. Hidden when none do. */
export function WaitingChanges({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [holds, setHolds] = React.useState<AdminHold[]>([]);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(
    () =>
      getAdminHolds()
        .then((list) =>
          setHolds(list.filter((hold) => hold.status === "pending")),
        )
        .catch(() => {}),
    [],
  );
  React.useEffect(() => void load(), [load]);

  const decide = async (hold: AdminHold, approve: boolean) => {
    const ok = await confirm({
      title: t(
        approve
          ? "settings.security.approveChange"
          : "settings.security.cancelChange",
      ),
      description: sentence(hold.summary),
      confirmLabel: t(
        approve
          ? "settings.security.approve"
          : "settings.security.cancelChangeButton",
      ),
      cancelLabel: t("common.close"),
      destructive: !approve,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await (approve ? approveAdminHold(hold.id) : cancelAdminHold(hold.id));
    } catch {
      toast.error(t("settings.saveFailed"));
    } finally {
      await load();
      setBusy(false);
    }
  };

  if (!holds.length) return null;
  return (
    <Block title={t("settings.security.waiting")}>
      <div className="flex flex-col gap-2">
        {holds.map((hold) => (
          <FactsRow
            key={hold.id}
            title={sentence(hold.summary)}
            facts={t("settings.security.waitingMeta", {
              name: hold.requestedByName,
              time: formatDateTime(hold.runsAt),
            })}
            actions={
              <>
                {hold.requestedBy !== userId && (
                  <Button
                    disabled={busy}
                    onClick={() => void decide(hold, true)}
                  >
                    {t("settings.security.approve")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void decide(hold, false)}
                >
                  {t("common.cancel")}
                </Button>
              </>
            }
          />
        ))}
      </div>
    </Block>
  );
}

/** How long a risky admin change waits, 0 when it does not. */
export function AdminWaitMinutes() {
  const { t } = useTranslation();
  const [state, setState] = React.useState<AdminHoldSettings | null>(null);
  const [minutes, setMinutes] = React.useState("0");

  React.useEffect(() => {
    getAdminHoldSettings()
      .then((next) => {
        setState(next);
        setMinutes(String(next.minutes));
      })
      .catch(() => {});
  }, []);

  const value = Number(minutes);
  const valid =
    minutes.trim() !== "" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_MINUTES;

  const save = async () => {
    try {
      const answer = await setAdminHoldMinutes(value);
      if (isAdminHoldTicket(answer)) {
        toast.info(t("admin.changeHeld", { minutes: answer.minutes }));
        setMinutes(String(state?.minutes ?? 0));
        return;
      }
      setState((current) => current && { ...current, minutes: value });
      toast.success(t("settings.security.adminWaitSaved"));
    } catch {
      toast.error(t("settings.saveFailed"));
    }
  };

  return (
    <SettingRow
      id="security.adminWait"
      label={t("settings.security.adminWait")}
      hint={t("settings.security.adminWaitHint")}
    >
      <div className="flex items-center gap-2">
        <Input
          type="number"
          min={0}
          max={MAX_MINUTES}
          value={minutes}
          disabled={!state || state.forcedByEnv}
          aria-label={t("settings.security.adminWait")}
          onChange={(event) => setMinutes(event.target.value)}
          className="w-auto"
        />
        {!state?.forcedByEnv && (
          <Button
            disabled={!state || !valid || value === state.minutes}
            onClick={() => void save()}
          >
            {t("common.save")}
          </Button>
        )}
      </div>
      {state?.forcedByEnv && (
        <Muted>
          {t("settings.security.adminWaitForced", { name: state.envName })}
        </Muted>
      )}
    </SettingRow>
  );
}
