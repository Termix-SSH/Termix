import { timeZone } from "@/lib/format";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { useHosts, usePluginApi, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { ErrorLine, FormRow } from "@/components/form-row";
import { FormStackContext } from "@/components/form-stack-context.js";
import { Input } from "@/components/input";
import { ToolbarSelect } from "@/components/panel-layout";
import { getErrorMessage } from "@/lib/error-message";
import type { WeeklyWindow } from "../../../types/alerts/types.js";
import { createAlertsApi, type MaintenanceInput } from "./api";
import { canMute, folderPaths, formatWhen } from "./maintenance-targets";
import {
  useMutedHost,
  type MaintenanceStore,
  type MuteTarget,
} from "./maintenance-store";
import { WindowFields } from "./schedule-fields";

type When = "1h" | "4h" | "until" | "repeat";

const WHENS: When[] = ["1h", "4h", "until", "repeat"];

/** Mutes alerts for a host or a folder, once or every week. */
export function MuteDialog({
  store,
  target,
}: {
  store: MaintenanceStore;
  target: MuteTarget;
}) {
  const { t } = useTranslation();
  const client = usePluginApi();
  const api = useMemo(() => createAlertsApi(client), [client]);
  const { hosts } = useHosts();
  const id = useId();

  const editable = useMemo(() => hosts.filter(canMute), [hosts]);
  const targets = useMemo(
    () => [
      ...folderPaths(editable).map((path) => ({
        value: `folder:${path}`,
        label: t("maintenance.folderTarget", { folder: path }),
      })),
      ...editable.map((host) => ({
        value: `host:${host.id}`,
        label: host.name || host.ip,
      })),
    ],
    [editable, t],
  );

  const given = target.hostId
    ? `host:${target.hostId}`
    : target.folder
      ? `folder:${target.folder}`
      : "";
  const [picked, setPicked] = useState(given);
  const [when, setWhen] = useState<When>("1h");
  const [until, setUntil] = useState("");
  const [repeat, setRepeat] = useState<WeeklyWindow>(() => ({
    days: [0],
    from: "02:00",
    to: "04:00",
    zone: timeZone(),
  }));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const current = useMutedHost(store, target.hostId ?? 0);
  const name = target.hostId
    ? (hosts.find((host) => Number(host.id) === target.hostId)?.name ?? "")
    : (target.folder ?? "");

  const times = () => {
    if (when === "1h") return { minutes: 60 };
    if (when === "4h") return { minutes: 240 };
    if (when === "until") {
      const at = new Date(until);
      return Number.isNaN(at.getTime()) || at.getTime() <= Date.now()
        ? null
        : { until: at.toISOString() };
    }
    return repeat.days.length && repeat.from && repeat.to ? { repeat } : null;
  };

  const save = async () => {
    const [kind, ...rest] = picked.split(":");
    const value = rest.join(":");
    if (!value) return setError(t("maintenance.pickTarget"));
    const chosen = times();
    if (!chosen) return setError(t("maintenance.badTime"));
    setBusy(true);
    try {
      await api.mute({
        ...(kind === "host" ? { hostId: Number(value) } : { folder: value }),
        ...chosen,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      } as MaintenanceInput);
      toast.success(t("maintenance.muted"));
      store.changed();
      store.close();
    } catch (failure) {
      setError(getErrorMessage(failure));
      setBusy(false);
    }
  };

  const unmute = async (windowId: number) => {
    setBusy(true);
    try {
      await api.unmute(windowId);
      store.changed();
      store.close();
    } catch (failure) {
      setError(getErrorMessage(failure));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && store.close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {name
              ? t("maintenance.titleFor", { name })
              : t("maintenance.title")}
          </DialogTitle>
          <DialogDescription>{t("maintenance.hint")}</DialogDescription>
        </DialogHeader>
        {current && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1">
              {t("maintenance.mutedBy", {
                by: current.by,
                until: formatWhen(current.until),
              })}
              {current.reason ? ` | ${current.reason}` : ""}
            </span>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void unmute(current.windowId)}
            >
              {t("maintenance.end")}
            </Button>
          </div>
        )}
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <FormStackContext.Provider value={true}>
            {!given && (
              <FormRow label={t("maintenance.target")}>
                <ToolbarSelect
                  label={t("maintenance.target")}
                  value={picked}
                  onChange={(value) => {
                    setPicked(value);
                    setError("");
                  }}
                  options={[
                    { value: "", label: t("maintenance.pickTarget") },
                    ...targets,
                  ]}
                  className="self-start"
                />
              </FormRow>
            )}
            <FormRow label={t("maintenance.when")}>
              <ToolbarSelect<When>
                label={t("maintenance.when")}
                value={when}
                onChange={(value) => {
                  setWhen(value);
                  setError("");
                }}
                options={WHENS.map((value) => ({
                  value,
                  label: t(`maintenance.whens.${value}`),
                }))}
                className="self-start"
              />
            </FormRow>
            {when === "until" && (
              <FormRow label={t("maintenance.until")} htmlFor={`${id}-until`}>
                <Input
                  id={`${id}-until`}
                  type="datetime-local"
                  value={until}
                  onChange={(event) => setUntil(event.target.value)}
                />
              </FormRow>
            )}
            {when === "repeat" && (
              <WindowFields value={repeat} onChange={setRepeat} />
            )}
            <FormRow label={t("maintenance.reason")} htmlFor={`${id}-reason`}>
              <Input
                id={`${id}-reason`}
                value={reason}
                maxLength={200}
                onChange={(event) => setReason(event.target.value)}
                placeholder={t("maintenance.reasonPlaceholder")}
              />
            </FormRow>
          </FormStackContext.Provider>
          {error && <ErrorLine>{error}</ErrorLine>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => store.close()}>
              {t("actions.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {t("maintenance.mute")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
