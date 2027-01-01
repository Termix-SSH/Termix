import { useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { ErrorLine } from "@/components/form-row";
import { AlertIcon } from "@/components/icons";
import { WarningLine } from "@/components/careful-mark";
import { carefulWarning } from "@/components/surface/careful-confirm";
import { apiErrorMessage } from "@/lib/error-message";
import { needsPassword, problemText } from "./problem-text";
import { SudoPasswordRow } from "./SudoPasswordRow";
import {
  withPassword,
  type TypedPasswords,
  type UpkeepApi,
} from "./upkeep-api";
import type { NamedHost } from "./UpdatesView";
import { useChecks } from "./use-checks";

/** Asks before a restart or shut down, and names every host. */
export function PowerDialog({
  api,
  action,
  hosts,
  onClose,
}: {
  api: UpkeepApi;
  action: "restart" | "shutdown";
  hosts: NamedHost[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { found, again } = useChecks(
    api,
    hosts.map((host) => host.id),
    false,
  );
  const [passwords, setPasswords] = useState<TypedPasswords>({});
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const checked = hosts.map((host) => ({ ...host, check: found.get(host.id) }));
  const locked = checked.filter((host) =>
    needsPassword(host.check?.problem ?? null),
  );
  const broken = checked.filter(
    (host) => host.check?.problem && !locked.includes(host),
  );
  const self = checked.filter((host) => host.check?.self);
  // One that can't be reached now may answer in a moment, so it can be tried.
  const waitsForPassword = locked.length === hosts.length && !typed;
  const lockedIds = locked.map((host) => host.id);

  const careful = carefulWarning(hosts.map((host) => host.id));

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      await api.start(
        action,
        hosts.map((host) => host.id),
        {
          passwords: typed
            ? withPassword(passwords, lockedIds, typed)
            : passwords,
        },
      );
      toast.success(
        t(`upkeep.power.${action}.started`, {
          count: hosts.length,
          name: hosts[0].name,
        }),
      );
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, t("upkeep.startFailed")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(`upkeep.power.${action}.title`, {
              count: hosts.length,
              name: hosts[0].name,
            })}
          </DialogTitle>
          <DialogDescription>
            {t(`upkeep.power.${action}.hint`)}
          </DialogDescription>
        </DialogHeader>
        {hosts.length > 1 && (
          <p className="max-h-side-list overflow-y-auto thin-scrollbar">
            {hosts.map((host) => host.name).join(", ")}
          </p>
        )}
        {careful && <WarningLine>{careful}</WarningLine>}
        {self.length > 0 && (
          <p className="flex items-start gap-1 text-warn">
            <AlertIcon className="size-icon shrink-0" />
            <span className="min-w-0 text-fg">
              {t(`upkeep.power.${action}.self`, {
                names: self.map((host) => host.name).join(", "),
              })}
            </span>
          </p>
        )}
        {broken.map((host) => (
          <ErrorLine key={host.id}>
            {`${host.name}: ${host.check ? problemText(t, host.check) : ""}`}
          </ErrorLine>
        ))}
        {locked.length > 0 && (
          <SudoPasswordRow
            names={locked.map((host) => host.name)}
            wrong={locked.some(
              (host) =>
                passwords[host.id] && host.check?.problem === "wrong_password",
            )}
            onTyping={setTyped}
            onSubmit={(value) => {
              setPasswords((before) => withPassword(before, lockedIds, value));
              again(lockedIds, value);
            }}
          />
        )}
        {error && <ErrorLine>{error}</ErrorLine>}
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            busy={busy}
            disabled={busy || waitsForPassword}
            onClick={() => void start()}
          >
            {t(`upkeep.power.${action}.confirm`, { count: hosts.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
