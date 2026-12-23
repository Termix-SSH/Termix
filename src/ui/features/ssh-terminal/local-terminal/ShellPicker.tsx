import { lazy, Suspense, useState } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { PlusIcon, TrashIcon } from "@/components/icons";
import { ToolbarSelect } from "@/components/panel-layout";
import { desktopBridge } from "@/lib/desktop-bridge";

const AddShellDialog = lazy(() => import("./AddShellDialog"));

export interface ShellChoice {
  id: string;
  name: string;
  custom: boolean;
}

/** Which shell this terminal runs, and the ones the user added. */
export function ShellPicker({
  shells,
  value,
  onChange,
}: {
  shells: ShellChoice[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const bridge = desktopBridge()?.localShells;
  // A shell that was removed falls back to the first, the default.
  const chosen = shells.find((shell) => shell.id === value) ?? shells[0];
  if (!chosen) return null;
  return (
    <div className="flex h-tool-row items-center justify-end gap-1 px-2">
      <ToolbarSelect
        value={chosen.id}
        label={t("terminal.localShell")}
        onChange={onChange}
        options={shells.map((shell) => ({
          value: shell.id,
          label: shell.name,
        }))}
      />
      {bridge && (
        <IconButton
          label={t("terminal.addShell")}
          onClick={() => setAdding(true)}
        >
          <PlusIcon />
        </IconButton>
      )}
      {bridge && chosen.custom && (
        <IconButton
          label={t("terminal.removeShell")}
          onClick={() =>
            void bridge.remove(chosen.id).then(() => onChange("default"))
          }
        >
          <TrashIcon />
        </IconButton>
      )}
      {adding && (
        <Suspense fallback={null}>
          <AddShellDialog
            onClose={() => setAdding(false)}
            onAdded={(id) => {
              setAdding(false);
              onChange(id);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
