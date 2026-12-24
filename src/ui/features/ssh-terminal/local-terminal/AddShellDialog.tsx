import { useState } from "react";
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
import { TextField } from "@/components/form-fields";
import { ErrorLine } from "@/components/form-row";
import { FormStackContext } from "@/components/form-stack-context";
import { desktopBridge } from "@/lib/desktop-bridge";

/**
 * Adds a shell to the local terminal. The program itself is picked and
 * confirmed in the desktop app's own dialogs, after this one.
 */
export default function AddShellDialog({
  onAdded,
  onClose,
}: {
  onAdded: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [args, setArgs] = useState("");
  const [cwd, setCwd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function choose() {
    const shells = desktopBridge()?.localShells;
    if (!shells) return;
    setBusy(true);
    setError("");
    try {
      const added = await shells.add({ name, args, cwd });
      if (added.id) return onAdded(added.id);
      if (added.reason === "folder") setError(t("terminal.shellFolderMissing"));
      if (added.reason === "limit") setError(t("terminal.shellLimit"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("terminal.addShell")}</DialogTitle>
          <DialogDescription>{t("terminal.addShellHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void choose();
          }}
        >
          <FormStackContext.Provider value={true}>
            <TextField
              label={t("terminal.shellName")}
              value={name}
              onChange={setName}
              placeholder={t("terminal.shellNamePlaceholder")}
            />
            <TextField
              label={t("terminal.shellArgs")}
              value={args}
              onChange={setArgs}
              placeholder="--login -i"
            />
            <TextField
              label={t("terminal.shellFolder")}
              value={cwd}
              onChange={setCwd}
              placeholder={t("terminal.shellFolderPlaceholder")}
            />
          </FormStackContext.Provider>
          {error && <ErrorLine>{error}</ErrorLine>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("terminal.chooseProgram")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
